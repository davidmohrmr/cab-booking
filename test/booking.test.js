// Run with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const { createApp } = require('../server');

const NOW = Date.UTC(2026, 11, 7, 14, 0); // Mon 2026-12-07 09:00 America/New_York
const D = '2026-12-09';                     // a Wednesday (open 06:00–22:00 by default)

async function setup() {
  const db = await openDb(process.env.TEST_DATABASE_URL ? { databaseUrl: process.env.TEST_DATABASE_URL } : { file: ':memory:' });
  await db.exec('DELETE FROM bookings; DELETE FROM blocks; DELETE FROM settings;');
  const { app, svc } = createApp({ db, password: 'pw-test', secret: 'secret-test', clock: () => NOW });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) });
  const book = (time, extra = {}) => post('/book', { name: 'Test Rider', phone: '555-111-2222', pickup: '1 Main St', dropoff: '2 Oak Ave', passengers: '1', date: D, time, trip: 'standard', ...extra });
  const login = async () => (await post('/driver/login', { password: 'pw-test' })).headers.get('set-cookie').split(';')[0];
  const settingsForm = (over = {}) => {
    const b = { businessName: 'One Transportation', businessPhone: '555-555-0123', serviceArea: 'Town', timezone: 'America/New_York', drivers: 'Ann', bufferMinutes: '15', minAdvanceMinutes: '60', maxAdvanceDays: '60', maxPassengers: '4', maxCustomMinutes: '240', slotStepMinutes: '30', allowCustomLength: 'on', defaultTripType: 'standard',
      trip_key_0: 'short', trip_label_0: 'Short trip', trip_min_0: '20', trip_key_1: 'standard', trip_label_1: 'Standard trip', trip_min_1: '30', trip_key_2: 'long', trip_label_2: 'Long trip', trip_min_2: '60', trip_key_3: 'airport', trip_label_3: 'Airport run', trip_min_3: '90' };
    for (const d of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) { b['open_' + d] = 'on'; b['open_time_' + d] = '06:00'; b['close_time_' + d] = '22:00'; }
    return { ...b, ...over };
  };
  return { db, svc, server, base, post, book, login, settingsForm, close: () => { server.closeAllConnections(); server.close(); db.close(); } };
}

test('one driver: overlapping booking is rejected server-side; adjacent is fine', async () => {
  const t = await setup();
  assert.equal((await t.book('10:00')).status, 302);            // holds 10:00–10:45
  const r = await t.book('10:30');                              // overlaps -> must fail
  assert.equal(r.status, 409);
  assert.equal((await t.book('10:00')).status, 409);            // identical time
  assert.equal((await t.book('09:30')).status, 409);            // 09:30–10:15 overlaps start
  assert.equal((await t.book('10:45', { phone: '555-333-4444' })).status, 400); // 10:45 not on 30-min grid -> closed
  assert.equal((await t.book('11:00')).status, 302);            // free
  assert.equal((await t.svc.listBookings(0, 1e9)).length, 2);
  t.close();
});

test('slot list hides taken times and cancelling frees them', async () => {
  const t = await setup();
  await t.book('10:00');
  const slots = async () => (await (await fetch(`${t.base}/api/slots?date=${D}&trip=standard`)).json()).slots.map((s) => s.value);
  let s = await slots();
  assert.ok(!s.includes('10:00') && !s.includes('09:30') && s.includes('11:00') && s.includes('09:00'));
  const cookie = await t.login();
  const id = (await t.svc.listBookings(0, 1e9))[0].id;
  await t.post(`/driver/booking/${id}/cancel`, {}, { cookie });
  s = await slots();
  assert.ok(s.includes('10:00'));
  t.close();
});

test('two drivers: two rides may overlap, third is rejected', async () => {
  const t = await setup();
  const cookie = await t.login();
  assert.equal((await t.post('/driver/settings', t.settingsForm({ drivers: 'Ann\nBob' }), { cookie })).status, 302);
  assert.equal((await t.book('10:00')).status, 302);
  assert.equal((await t.book('10:00')).status, 302);
  assert.equal((await t.book('10:30')).status, 409);
  t.close();
});

test('per-booking duration: long trip holds the driver longer, and needs a long enough gap', async () => {
  const t = await setup();
  assert.equal((await t.book('14:00', { trip: 'airport' })).status, 302);   // 90+15 -> until 15:45
  const b = (await t.svc.listBookings(0, 1e9))[0];
  assert.equal(b.end_min - b.start_min, 105);
  assert.equal((await t.book('15:00')).status, 409);   // standard inside airport run
  assert.equal((await t.book('15:30')).status, 409);
  assert.equal((await t.book('16:00')).status, 302);   // after 15:45
  // an airport run at 13:00 would run to 14:45 and collide with the 14:00 job; a short trip at 13:00 (20+15) fits
  const slots = async (q) => (await (await fetch(`${t.base}/api/slots?date=${D}&${q}`)).json()).slots.map((s) => s.value);
  assert.ok(!(await slots('trip=airport')).includes('13:00'));
  assert.ok((await slots('trip=short')).includes('13:00'));
  // customer-entered length
  assert.ok(!(await slots('trip=custom&minutes=120')).includes('13:00'));
  assert.equal((await t.book('17:00', { trip: 'custom', customMinutes: '999' })).status, 400); // above owner max
  assert.equal((await t.book('17:00', { trip: 'custom', customMinutes: '120' })).status, 302);
  assert.equal((await t.book('18:00')).status, 409);   // 17:00 custom holds to 19:15
  t.close();
});

test('blocks: all-driver block rejects; single-driver block leaves capacity with 2 drivers', async () => {
  const t = await setup();
  const cookie = await t.login();
  await t.post('/driver/settings', t.settingsForm({ drivers: 'Ann\nBob' }), { cookie });
  await t.post('/driver/block', { date: D, startTime: '12:00', endDate: D, endTime: '13:00', driver: 'Ann', reason: 'lunch' }, { cookie });
  assert.equal((await t.book('12:00')).status, 302);   // Bob still free
  assert.equal((await t.book('12:00')).status, 409);   // now Bob busy, Ann off
  await t.post('/driver/block', { date: D, startTime: '15:00', endDate: D, endTime: '16:00', driver: '', reason: 'all off' }, { cookie });
  assert.equal((await t.book('15:00')).status, 409);
  assert.equal((await t.book('14:30')).status, 409);   // 14:30–15:15 runs into the block
  assert.equal((await t.book('14:00')).status, 302);   // 14:00–14:45 ok
  t.close();
});

test('notice, hours, validation, settings changes', async () => {
  const t = await setup();
  assert.equal((await t.book('09:30', { date: '2026-12-07' })).status, 400); // 09:30 today is < 1h notice (now 09:00)
  const cookie = await t.login();
  assert.equal((await t.book('23:00')).status, 400);                         // after hours
  assert.equal((await t.book('10:00', { passengers: '9' })).status, 400);
  assert.equal((await t.book('10:00', { phone: '12' })).status, 400);
  // settings need login
  assert.equal((await fetch(t.base + '/driver/settings', { redirect: 'manual' })).status, 302);
  assert.equal((await t.post('/driver/settings', t.settingsForm({ businessName: 'X' }))).status, 302); // redirected to login, not saved
  assert.notEqual(t.svc && (await (await fetch(t.base + '/')).text()).includes('>X<'), true);
  // owner changes name, hours (Wed closed), buffer and min notice
  const f = t.settingsForm({ businessName: 'Sam\'s Cabs', bufferMinutes: '30', minAdvanceMinutes: '180' }); delete f.open_wed;
  assert.equal((await t.post('/driver/settings', f, { cookie })).status, 302);
  assert.ok((await (await fetch(t.base + '/')).text()).includes('Sam&#39;s Cabs'));
  assert.equal((await t.book('10:00')).status, 400);                         // Wednesday now closed
  const bad = await t.post('/driver/settings', t.settingsForm({ bufferMinutes: 'abc' }), { cookie });
  assert.equal(bad.status, 400);
  // buffer 30 applies to new bookings: standard = 60 min
  await t.post('/driver/settings', t.settingsForm({ bufferMinutes: '30' }), { cookie });
  await t.book('10:00', { date: '2026-12-10' });
  const b = (await t.svc.listBookings(0, 1e9))[0];
  assert.equal(b.end_min - b.start_min, 60);
  t.close();
});

test('dashboard requires login', async () => {
  const t = await setup();
  const r = await fetch(t.base + '/driver', { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal((await t.post('/driver/login', { password: 'nope' })).status, 401);
  t.close();
});

test('race: many simultaneous requests for the same time -> exactly one succeeds (1 driver)', async () => {
  const t = await setup();
  const N = 8;
  const results = await Promise.all(Array.from({ length: N }, (_, i) => t.book('10:00', { name: 'Racer ' + i, phone: '555-111-22' + String(10 + i) })));
  const codes = results.map((r) => r.status).sort();
  const ok = codes.filter((c) => c === 302).length;
  assert.equal(ok, 1, 'statuses: ' + codes.join(','));
  assert.equal((await t.svc.listBookings(0, 1e9)).length, 1);
  t.close();
});

test('race: 2 drivers, 8 simultaneous requests -> exactly two succeed', async () => {
  const t = await setup();
  const cookie = await t.login();
  await t.post('/driver/settings', t.settingsForm({ drivers: 'Ann\nBob' }), { cookie });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => t.book('10:00', { name: 'Racer ' + i })));
  assert.equal(results.filter((r) => r.status === 302).length, 2, results.map((r) => r.status).join(','));
  t.close();
});

test('restore of a cancelled ride is refused if the slot was taken meanwhile', async () => {
  const t = await setup();
  await t.book('10:00');
  const first = (await t.svc.listBookings(0, 1e9))[0];
  const cookie = await t.login();
  await t.post(`/driver/booking/${first.id}/cancel`, {}, { cookie });
  await t.book('10:00');
  await t.post(`/driver/booking/${first.id}/restore`, {}, { cookie });
  assert.equal((await t.svc.getBookingById(first.id)).status, 'cancelled');
  t.close();
});
