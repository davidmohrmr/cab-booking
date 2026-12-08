const crypto = require('crypto');
const { toMin, fromMin, nowLocalMin } = require('./time');


const REF_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function makeRef() {
  const b = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += REF_CHARS[b[i] % REF_CHARS.length];
  return s.slice(0, 3) + '-' + s.slice(3);
}

class BookingError extends Error {
  constructor(code, message, fields) { super(message); this.code = code; this.fields = fields; }
}

// `getCfg` returns the CURRENT settings every call, so changes the owner saves in the
// dashboard apply immediately (driver count, hours, buffer, trip durations...).
const isUniqueViolation = (e) => e && (e.code === '23505' || /UNIQUE constraint failed/.test(e.message || ''));
const isBusy = (e) => e && (e.code === 'SQLITE_BUSY' || e.code === 'SQLITE_BUSY_SNAPSHOT' || e.code === '40001' || e.code === '40P01');

function createService(db, getCfg, clock = () => Date.now()) {
  const nowMin = () => nowLocalMin(getCfg().timezone, clock());

  // Peak number of drivers already busy at any moment within [s, e).
  // Each booking uses its own stored start/end (its real duration), blocks use weight
  // = all drivers (or 1 if a single named driver is off).
  const RIDES_SQL = `SELECT start_min, end_min, 1 AS w FROM bookings
       WHERE status IN ('pending','confirmed') AND start_min < ? AND end_min > ? AND (CAST(? AS INTEGER) IS NULL OR id <> ?)`;
  const BLKS_SQL = `SELECT start_min, end_min, CASE WHEN driver = '' THEN ? ELSE 1 END AS w FROM blocks WHERE start_min < ? AND end_min > ?`;
  function peakFrom(rides, blks, s, e) {
    const items = rides.concat(blks);
    const points = new Set([s]);
    for (const it of items) if (it.start_min > s && it.start_min < e) points.add(it.start_min);
    let peak = 0;
    for (const p of points) {
      let load = 0;
      for (const it of items) if (it.start_min <= p && it.end_min > p) load += it.w;
      peak = Math.max(peak, load);
    }
    return peak;
  }
  async function peakLoad(s, e, ignoreBookingId, txq = db) {
    const cfg = getCfg();
    return peakFrom(await txq.all(RIDES_SQL, e, s, ignoreBookingId ?? null, ignoreBookingId ?? null), await txq.all(BLKS_SQL, cfg.driverCount, e, s), s, e);
  }
  function peakLoadSync(s, e, ignoreBookingId, q) {
    const cfg = getCfg();
    return peakFrom(q.all(RIDES_SQL, e, s, ignoreBookingId ?? null, ignoreBookingId ?? null), q.all(BLKS_SQL, cfg.driverCount, e, s), s, e);
  }
  const hasCapacity = async (s, e, ignoreId, txq = db) => (await peakLoad(s, e, ignoreId, txq)) < getCfg().driverCount;

  // Runs `fn` inside a transaction holding the booking lock. On SQLite the whole transaction is
  // synchronous (fn gets a sync handle); on Postgres it is a transaction that locks the
  // 'booking' row (SELECT ... FOR UPDATE) so concurrent writers wait.
  const sqliteMode = db.kind === 'sqlite';
  function runTx(syncFn, asyncFn) {
    return sqliteMode ? db.txSync(syncFn) : db.tx(asyncFn);
  }

  // Resolve a trip choice into { label, minutes }. `custom` = customer-entered minutes.
  function resolveTrip(tripKey, customMinutes) {
    const cfg = getCfg();
    if (tripKey === 'custom') {
      const m = parseInt(customMinutes, 10);
      if (!cfg.allowCustomLength) throw new BookingError('invalid', 'Please choose a trip type.', { trip: 'Please choose a trip type.' });
      if (!(m >= 5 && m <= cfg.maxCustomMinutes)) {
        const msg = `Estimated trip length must be 5–${cfg.maxCustomMinutes} minutes.`;
        throw new BookingError('invalid', msg, { custom: msg });
      }
      return { label: `Custom (~${m} min)`, minutes: m };
    }
    const t = cfg.tripTypes.find((x) => x.key === (tripKey || cfg.defaultTripType));
    if (!t) throw new BookingError('invalid', 'Please choose a trip type.', { trip: 'Please choose a trip type.' });
    return { label: t.label, minutes: t.minutes };
  }

  function hoursFor(dateStr) {
    const m = toMin(dateStr, '00:00');
    return m === null ? null : getCfg().hours[fromMin(m).dow] || null;
  }
  function hourSlots(dateStr) {
    const h = hoursFor(dateStr);
    if (!h) return [];
    const open = toMin(dateStr, h.open), close = toMin(dateStr, h.close);
    const out = [];
    for (let t = open; t < close; t += getCfg().slotStepMinutes) out.push(t);
    return out;
  }

  // Times a ride of this trip length could start on `dateStr` (capacity uses ITS duration).
  async function availableSlots(dateStr, trip, { ignoreNotice = false } = {}) {
    const cfg = getCfg();
    const len = trip.minutes + cfg.bufferMinutes;
    const now = nowMin();
    const earliest = ignoreNotice ? -Infinity : now + cfg.minAdvanceMinutes;
    const latest = now + cfg.maxAdvanceDays * 1440;
    const out = [];
    for (const t of hourSlots(dateStr)) if (t >= earliest && t <= latest && await hasCapacity(t, t + len)) out.push(t);
    return out.map((t) => fromMin(t).time);
  }

  const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

  // The single place bookings are validated and written. Capacity check + insert run in one
  // immediate transaction, so two simultaneous requests can never both take the last slot.
  async function createBooking(input, { source = 'online', ignoreNotice = false, ignoreHours = false, sample = 0, status } = {}) {
    const cfg = getCfg();
    const f = {
      name: clean(input.name, 80), phone: clean(input.phone, 30), email: clean(input.email, 120),
      pickup: clean(input.pickup, 200), dropoff: clean(input.dropoff, 200),
      notes: clean(input.notes, 500), date: clean(input.date, 10), time: clean(input.time, 5),
      passengers: parseInt(input.passengers, 10),
    };
    const errors = {};
    if (f.name.length < 2) errors.name = 'Please enter your name.';
    if (f.phone.replace(/\D/g, '').length < 7) errors.phone = 'Please enter a phone number we can reach you on.';
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) errors.email = 'That email doesn\'t look right.';
    if (f.pickup.length < 3) errors.pickup = 'Please enter a pickup address.';
    if (f.dropoff.length < 3) errors.dropoff = 'Please enter a drop-off address.';
    if (!(f.passengers >= 1 && f.passengers <= cfg.maxPassengers)) errors.passengers = `Passengers must be 1–${cfg.maxPassengers}.`;
    const start = toMin(f.date, f.time);
    if (start === null) errors.time = 'Please pick a date and time.';
    let trip;
    try { trip = resolveTrip(clean(input.trip, 40), input.customMinutes); } catch (e) { if (e.fields) Object.assign(errors, e.fields); else throw e; }
    if (Object.keys(errors).length) throw new BookingError('invalid', 'Please fix the highlighted fields.', errors);

    const now = nowMin();
    if (!ignoreNotice) {
      if (start < now + cfg.minAdvanceMinutes) {
        const m = cfg.minAdvanceMinutes;
        const txt = m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`;
        throw new BookingError('too_soon', `Rides must be booked at least ${txt} ahead. Please call ${cfg.businessPhone} for something sooner.`, { time: 'Pick a later time.' });
      }
      if (start > now + cfg.maxAdvanceDays * 1440) throw new BookingError('too_far', `We can only take bookings up to ${cfg.maxAdvanceDays} days ahead.`);
    }
    if (!ignoreHours && !hourSlots(f.date).includes(start)) {
      throw new BookingError('closed', 'That time is outside our booking hours. Please choose one of the available times.');
    }
    const end = start + trip.minutes + cfg.bufferMinutes;

    const UNAVAILABLE = "Sorry, that time isn't available for a trip of that length. Please choose another time.";
    const INS = `INSERT INTO bookings (ref,name,phone,email,pickup,dropoff,passengers,notes,trip_label,duration_min,start_min,end_min,status,source,sample)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`;
    const vals = () => [makeRef(), f.name, f.phone, f.email || null, f.pickup, f.dropoff, f.passengers, f.notes || null,
      trip.label, trip.minutes, start, end, status || (source === 'driver' ? 'confirmed' : 'pending'), source, sample ? 1 : 0];

    // SQLite: fully synchronous transaction (cannot interleave).
    const sqliteFn = (q) => {
      if (peakLoadSync(start, end, null, q) >= cfg.driverCount) throw new BookingError('unavailable', UNAVAILABLE);
      for (let i = 0; i < 5; i++) {
        q.exec('SAVEPOINT ins');
        try { const r = q.run(INS, ...vals()); q.exec('RELEASE SAVEPOINT ins'); return r.lastId; }
        catch (e) { q.exec('ROLLBACK TO SAVEPOINT ins'); if (!isUniqueViolation(e)) throw e; }
      }
      throw new Error('could not allocate reference');
    };
    // Postgres: the transaction holds a row lock on locks('booking') (see lib/db.js), so
    // concurrent booking attempts queue up and each re-checks capacity after the previous commits.
    const pgFn = async (t) => {
      if (!(await hasCapacity(start, end, null, t))) throw new BookingError('unavailable', UNAVAILABLE);
      for (let i = 0; i < 5; i++) {
        await t.exec('SAVEPOINT ins');
        try { const r = await t.run(INS, ...vals()); await t.exec('RELEASE SAVEPOINT ins'); return r.lastId; }
        catch (e) { await t.exec('ROLLBACK TO SAVEPOINT ins'); if (!isUniqueViolation(e)) throw e; }
      }
      throw new Error('could not allocate reference');
    };
    const id = await runTx(sqliteFn, pgFn);
    return getBookingById(id);
  }

  const decorate = (b) => (b ? { ...b, ...(({ date, time }) => ({ date, time }))(fromMin(b.start_min)), end_time: fromMin(b.end_min).time } : b);
  const getBookingById = async (id) => decorate(await db.get('SELECT * FROM bookings WHERE id=?', id));
  const getBookingByRef = async (ref) => decorate(await db.get('SELECT * FROM bookings WHERE ref=?', String(ref).toUpperCase()));

  async function setStatus(id, status) {
    const ERR = "Can't restore: that time is now taken.";
    const syncFn = (q) => {
      const b = decorate(q.get('SELECT * FROM bookings WHERE id=?', id));
      if (!b) return false;
      if (b.status === 'cancelled' && status !== 'cancelled' && peakLoadSync(b.start_min, b.end_min, b.id, q) >= getCfg().driverCount) throw new BookingError('unavailable', ERR);
      q.run('UPDATE bookings SET status=? WHERE id=?', status, id);
      return true;
    };
    const asyncFn = async (t) => {
      const b = decorate(await t.get('SELECT * FROM bookings WHERE id=?', id));
      if (!b) return false;
      if (b.status === 'cancelled' && status !== 'cancelled' && !(await hasCapacity(b.start_min, b.end_min, b.id, t))) throw new BookingError('unavailable', ERR);
      await t.run('UPDATE bookings SET status=? WHERE id=?', status, id);
      return true;
    };
    return runTx(syncFn, asyncFn);
  }
  const listBookings = async (from, to) => (await db.all('SELECT * FROM bookings WHERE start_min >= ? AND start_min < ? ORDER BY start_min, id', from, to)).map(decorate);

  async function addBlock({ date, startTime, endDate, endTime, driver, reason }) {
    const cfg = getCfg();
    const s = toMin(date, startTime), e = toMin(endDate || date, endTime);
    if (s === null || e === null || e <= s) throw new BookingError('invalid', 'Block needs a valid start and a later end.');
    const who = cfg.drivers.includes(driver) ? driver : '';
    const conflicts = (await db.get(`SELECT COUNT(*) c FROM bookings WHERE status IN ('pending','confirmed') AND start_min < ? AND end_min > ?`, e, s)).c;
    const id = (await db.run('INSERT INTO blocks (start_min,end_min,driver,reason) VALUES (?,?,?,?) RETURNING id', s, e, who, clean(reason, 120) || null)).lastId;
    return { id, conflicts };
  }
  const listBlocks = async (from) => (await db.all('SELECT * FROM blocks WHERE end_min > ? ORDER BY start_min', from)).map((b) => ({ ...b, s: fromMin(b.start_min), e: fromMin(b.end_min) }));
  const deleteBlock = (id) => db.run('DELETE FROM blocks WHERE id=?', id);

  return { resolveTrip, availableSlots, createBooking, getBookingById, getBookingByRef, setStatus, listBookings,
    addBlock, listBlocks, deleteBlock, hoursFor, hasCapacity, now: nowMin };
}
module.exports = { createService, BookingError };
