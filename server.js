const path = require('path');
const express = require('express');
const { createSettingsStore } = require('./lib/settings');
const { openDb } = require('./lib/db');
const { createService, BookingError } = require('./lib/booking');
const { toMin, fromMin, fmtDate, fmtTime } = require('./lib/time');
const auth = require('./lib/auth');
const views = require('./lib/views');

function loadEnv() {
  try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* .env optional */ }
}

const secureCookie = (req) => (process.env.COOKIE_SECURE === '1' || req.secure || req.get('x-forwarded-proto') === 'https' ? '; Secure' : '');

function createApp({ db, password, secret, clock } = {}) {
  const store = createSettingsStore(db);
  let CFG = null;
  const cfg = () => CFG;
  const refreshCfg = async () => { CFG = await store.get(); };
  const svc = createService(db, cfg, clock);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(async (req, res, next) => { try { await refreshCfg(); next(); } catch (e) { next(e); } });
  const loginLimit = auth.rateLimiter(8, 10 * 60 * 1000);
  const bookLimit = auth.rateLimiter(15, 10 * 60 * 1000);

  const dateRange = () => {
    const today = fromMin(svc.now()).date;
    const max = fromMin(svc.now() + cfg().maxAdvanceDays * 1440).date;
    return { minDate: today, maxDate: max };
  };

  // ---------- customer ----------
  app.get('/', async (req, res) => { res.send(views.bookingPage(cfg(), { ...dateRange() })); });

  app.get('/api/slots', async (req, res) => {
    const date = String(req.query.date || '');
    if (toMin(date, '00:00') === null) return res.status(400).json({ error: 'bad date' });
    let trip;
    try { trip = svc.resolveTrip(String(req.query.trip || ''), req.query.minutes); } catch (e) { return res.status(400).json({ error: e.message }); }
    const h = svc.hoursFor(date);
    res.json({ date, closed: !h, trip, slots: (await svc.availableSlots(date, trip)).map((t) => ({ value: t, label: fmtTime(t) })) });
  });

  app.post('/book', async (req, res) => {
    if (!bookLimit(req.ip)) return res.status(429).send('Too many requests. Please try again in a few minutes.');
    if (req.body.website) return res.redirect('/'); // honeypot (hidden field bots fill in)
    try {
      const b = await svc.createBooking(req.body);
      res.redirect('/booking/' + b.ref);
    } catch (e) {
      if (!(e instanceof BookingError)) { console.error(e); return res.status(500).send('Something went wrong.'); }
      res.status(e.code === 'unavailable' ? 409 : 400).send(views.bookingPage(cfg(), {
        values: req.body, errors: e.fields || {}, message: e.message, ...dateRange(),
      }));
    }
  });

  app.get('/booking/:ref', async (req, res) => {
    const b = await svc.getBookingByRef(req.params.ref);
    if (!b) return res.status(404).send(views.layout(cfg(), 'Not found', '<div class="card center"><h1>Booking not found</h1><a class="btn" href="/">Book a ride</a></div>'));
    res.send(views.confirmationPage(cfg(), b));
  });

  // ---------- driver ----------
  const isAuthed = (req) => auth.validToken(secret, auth.parseCookies(req.headers.cookie)[auth.COOKIE]);
  const requireAuth = (req, res, next) => (isAuthed(req) ? next() : res.redirect('/driver/login'));
  const back = (res, msg) => res.redirect('/driver' + (msg ? '?msg=' + encodeURIComponent(msg) : ''));

  app.get('/driver/login', async (req, res) => { return isAuthed(req) ? res.redirect('/driver') : res.send(views.loginPage(cfg())); });
  app.post('/driver/login', async (req, res) => {
    if (!loginLimit(req.ip)) return res.status(429).send(views.loginPage(cfg(), 'Too many attempts. Wait a few minutes.'));
    if (!auth.passwordOk(req.body.password || '', password)) return res.status(401).send(views.loginPage(cfg(), 'Wrong password.'));
    res.set('Set-Cookie', `${auth.COOKIE}=${auth.makeToken(secret)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${auth.MAX_AGE}${secureCookie(req)}`);
    res.redirect('/driver');
  });
  app.post('/driver/logout', async (req, res) => {
    res.set('Set-Cookie', `${auth.COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.redirect('/driver/login');
  });

  app.get('/driver', requireAuth, async (req, res) => {
    const now = svc.now();
    const today = fromMin(now).date;
    const dayStart = toMin(today, '00:00');
    const tomorrow = dayStart + 1440;
    const todayRides = await svc.listBookings(dayStart, tomorrow);
    const upcoming = await svc.listBookings(tomorrow, tomorrow + 400 * 1440);
    const byDay = new Map();
    for (const b of upcoming) { if (!byDay.has(b.date)) byDay.set(b.date, []); byDay.get(b.date).push(b); }
    const recentPast = (await svc.listBookings(dayStart - 7 * 1440, dayStart)).reverse();
    const pendingCount = [...todayRides, ...upcoming].filter((b) => b.status === 'pending').length;
    res.send(views.dashboardPage(cfg(), {
      today, todayRides, upcomingByDay: [...byDay.entries()], recentPast,
      blocks: await svc.listBlocks(now), msg: req.query.msg, pendingCount,
      nowText: fmtDate(today) + ' · ' + fmtTime(fromMin(now).time), minDate: today,
    }));
  });

  app.post('/driver/booking/:id/:action', requireAuth, async (req, res) => {
    const map = { confirm: 'confirmed', done: 'done', cancel: 'cancelled', restore: 'confirmed' };
    const st = map[req.params.action];
    if (!st) return res.sendStatus(404);
    try {
      return back(res, await svc.setStatus(+req.params.id, st) ? 'Updated.' : 'Ride not found.');
    } catch (e) { return back(res, e.message); }
  });

  app.post('/driver/booking', requireAuth, async (req, res) => {
    try {
      const b = await svc.createBooking(req.body, { source: 'driver', ignoreNotice: true, ignoreHours: true });
      back(res, `Added ride ${b.ref}.`);
    } catch (e) {
      if (e instanceof BookingError) return back(res, e.fields ? Object.values(e.fields).join(' ') : e.message);
      throw e;
    }
  });

  app.post('/driver/block', requireAuth, async (req, res) => {
    try {
      const r = await svc.addBlock(req.body);
      back(res, r.conflicts ? `Time blocked, but ${r.conflicts} existing ride(s) overlap it — check them and cancel/reschedule.` : 'Time blocked.');
    } catch (e) {
      if (e instanceof BookingError) return back(res, e.message);
      throw e;
    }
  });
  app.post('/driver/block/:id/delete', requireAuth, async (req, res) => { await svc.deleteBlock(+req.params.id); back(res, 'Block removed.'); });

  // ---------- settings (owner-editable, stored in the database) ----------
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  function parseSettingsForm(b) {
    const hours = {};
    for (const d of DAYS) hours[d] = b['open_' + d] ? { open: String(b['open_time_' + d] || ''), close: String(b['close_time_' + d] || '') } : null;
    const tripTypes = [];
    for (let i = 0; i < 12; i++) if (b['trip_label_' + i] !== undefined) tripTypes.push({ key: b['trip_key_' + i], label: b['trip_label_' + i], minutes: b['trip_min_' + i] });
    return { ...b, hours, tripTypes, drivers: b.drivers, allowCustomLength: !!b.allowCustomLength };
  }
  app.get('/driver/settings', requireAuth, async (req, res) => { res.send(views.settingsPage(cfg(), { msg: req.query.msg })); });
  app.post('/driver/settings', requireAuth, async (req, res) => {
    const r = await store.save(parseSettingsForm(req.body));
    if (r.errors.length) return res.status(400).send(views.settingsPage(cfg(), { values: r.value, errors: r.errors }));
    res.redirect('/driver/settings?msg=' + encodeURIComponent('Settings saved.'));
  });
  app.post('/driver/settings/reset', requireAuth, async (req, res) => { await store.reset(); res.redirect('/driver/settings?msg=' + encodeURIComponent('Settings reset to defaults.')); });

  app.use(async (req, res) => { res.status(404).send(views.layout(cfg(), 'Not found', '<div class="card center"><h1>Page not found</h1><a class="btn" href="/">Book a ride</a></div>')); });
  app.use((err, req, res, next) => { console.error(err); res.status(500).send('Something went wrong.'); });
  return { app, svc };
}

if (require.main === module) {
  loadEnv();
  const password = process.env.DRIVER_PASSWORD || process.env.DASHBOARD_PASSWORD; // DASHBOARD_PASSWORD = old name
  const secret = process.env.SESSION_SECRET;
  if (!password || !secret) {
    console.error('Missing DRIVER_PASSWORD or SESSION_SECRET. Set them as environment variables (or in .env locally).');
    process.exit(1);
  }
  openDb().then(async (db) => {
    const { app } = createApp({ db, password, secret });
    const port = process.env.PORT || 3000;
    app.listen(port, () => console.log(`Booking app on port ${port}  (database: ${db.kind}, driver: /driver)`));
  }).catch((e) => { console.error('Could not open the database:', e.message); process.exit(1); });
}
module.exports = { createApp, openDb };
