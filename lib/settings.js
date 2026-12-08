const defaults = require('../settings');
const { DAYS, toMin } = require('./time');

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = (t) => { const m = HHMM.exec(t); return m ? String(m[1]).padStart(2, '0') + ':' + m[2] : null; };
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';
const txt = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const int = (v) => (/^\s*-?\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);

// Validate + normalise a full settings object. Returns { value, errors[] }.
function normalise(input) {
  const errors = [];
  const out = {};
  out.businessName = txt(input.businessName, 80); if (!out.businessName) errors.push('Business name is required.');
  out.businessPhone = txt(input.businessPhone, 30); if (out.businessPhone.replace(/\D/g, '').length < 7) errors.push('Enter a valid business phone number.');
  out.serviceArea = txt(input.serviceArea, 200);
  out.timezone = txt(input.timezone, 60);
  try { new Intl.DateTimeFormat('en', { timeZone: out.timezone }); } catch { errors.push('Unknown time zone (use a name like America/Chicago).'); out.timezone = defaults.timezone; }

  const names = (Array.isArray(input.drivers) ? input.drivers : String(input.drivers || '').split(/\r?\n/)).map((n) => txt(n, 40)).filter(Boolean);
  if (names.length < 1 || names.length > 20) errors.push('Enter between 1 and 20 driver names (one per line).');
  out.drivers = names.slice(0, 20);

  const rng = (k, label, lo, hi) => { const n = int(input[k]); if (!(n >= lo && n <= hi)) { errors.push(`${label} must be a whole number from ${lo} to ${hi}.`); return defaults[k]; } return n; };
  out.bufferMinutes = rng('bufferMinutes', 'Buffer after each ride', 0, 240);
  out.minAdvanceMinutes = rng('minAdvanceMinutes', 'Minimum advance notice (minutes)', 0, 10080);
  out.maxAdvanceDays = rng('maxAdvanceDays', 'Booking window (days)', 1, 365);
  out.maxPassengers = rng('maxPassengers', 'Max passengers', 1, 12);
  out.maxCustomMinutes = rng('maxCustomMinutes', 'Longest custom trip (minutes)', 10, 720);
  const step = int(input.slotStepMinutes);
  if (![10, 15, 20, 30, 60].includes(step)) { errors.push('Start-time interval must be 10, 15, 20, 30 or 60 minutes.'); out.slotStepMinutes = defaults.slotStepMinutes; } else out.slotStepMinutes = step;
  out.allowCustomLength = input.allowCustomLength === true || input.allowCustomLength === 'on' || input.allowCustomLength === '1';

  const trips = []; const seen = new Set();
  for (const t of input.tripTypes || []) {
    const label = txt(t.label, 40); if (!label && !String(t.minutes ?? '').trim()) continue;
    const minutes = int(t.minutes);
    if (!label || !(minutes >= 5 && minutes <= 720)) { errors.push(`Trip type "${label || '(no name)'}" needs a name and 5–720 minutes.`); continue; }
    let key = /^[a-z0-9-]{1,40}$/.test(t.key || '') ? t.key : slug(label), n = 2; const base = key; while (seen.has(key) || key === 'custom') key = base + '-' + n++;
    seen.add(key); trips.push({ key, label, minutes });
  }
  if (!trips.length) { errors.push('Add at least one trip type.'); out.tripTypes = defaults.tripTypes; } else out.tripTypes = trips;
  out.defaultTripType = (out.tripTypes.find((t) => t.minutes === 30) || out.tripTypes[0]).key;
  if (input.defaultTripType && out.tripTypes.some((t) => t.key === input.defaultTripType)) out.defaultTripType = input.defaultTripType;

  out.hours = {};
  for (const d of DAYS) {
    const h = input.hours && input.hours[d];
    if (!h) { out.hours[d] = null; continue; }
    const open = pad(h.open), close = pad(h.close);
    if (!open || !close || toMin('2000-01-01', close) <= toMin('2000-01-01', open)) { errors.push(`${d.toUpperCase()}: opening time must be before closing time (or mark the day closed).`); out.hours[d] = defaults.hours[d]; }
    else out.hours[d] = { open, close };
  }
  if (!DAYS.some((d) => out.hours[d])) errors.push('Open at least one day of the week.');
  return { value: out, errors };
}

function createSettingsStore(db) {
  let cache = null;
  let loadedAt = 0;
  const TTL = 15000; // re-read settings from the DB at most every 15 s (so another instance's edits show up)
  const read = async () => { const r = await db.get("SELECT value FROM settings WHERE key='config'"); return r ? JSON.parse(r.value) : {}; };
  async function get() {
    if (!cache || Date.now() - loadedAt > TTL) {
      const merged = { ...JSON.parse(JSON.stringify(defaults)), ...(await read()) };
      // Defensive: re-normalise so a hand-edited DB can't break the app.
      const { value } = normalise(merged);
      cache = { ...value, driverCount: value.drivers.length };
      loadedAt = Date.now();
    }
    return cache;
  }
  async function save(input) {
    const { value, errors } = normalise(input);
    if (errors.length) return { errors, value };
    await db.run("INSERT INTO settings(key,value) VALUES('config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(value));
    cache = null;
    return { errors: [], value };
  }
  async function reset() { await db.run("DELETE FROM settings WHERE key='config'"); cache = null; }
  return { get, save, reset };
}
module.exports = { createSettingsStore, normalise };
