// Dev helper: adds sample bookings to the RUNNING server, tests overlap rejection, flags them as sample.
const fs = require('fs');
process.loadEnvFile(__dirname + '/../.env');
const base = 'http://localhost:' + (process.env.PORT || 3000);
const post = (p, b, h = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...h }, body: new URLSearchParams(b) });
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const today = new Date(), tom = new Date(Date.now() + 864e5), d2 = new Date(Date.now() + 2 * 864e5);
const cust = (o) => ({ passengers: '1', trip: 'standard', ...o });
(async () => {
  const cookie = (await post('/driver/login', { password: process.env.DRIVER_PASSWORD })).headers.get('set-cookie').split(';')[0];
  const out = [];
  const log = (name, r, want) => { out.push(`${r.status === want ? 'PASS' : 'FAIL'}  ${name} -> HTTP ${r.status} (expected ${want})`); };
  log('book Tomorrow 09:00 standard (45m)', await post('/book', cust({ name: 'Maria Lopez', phone: '555-201-1001', pickup: '14 Elm St', dropoff: 'Downtown Clinic', date: ymd(tom), time: '09:00', notes: 'Wheelchair folded in trunk' })), 302);
  log('OVERLAP Tomorrow 09:30 (inside 09:00-09:45) rejected', await post('/book', cust({ name: 'Bad Overlap', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', date: ymd(tom), time: '09:30' })), 409);
  log('OVERLAP Tomorrow 09:00 identical time rejected', await post('/book', cust({ name: 'Bad Same', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', date: ymd(tom), time: '09:00' })), 409);
  log('book Tomorrow 10:00 standard (back-to-back, allowed)', await post('/book', cust({ name: 'Tom Baker', phone: '555-201-1002', email: 'tom@example.com', pickup: '88 Oak Ave', dropoff: 'Train Station', passengers: '2', date: ymd(tom), time: '10:00' })), 302);
  log('book Tomorrow 14:00 airport run (90+15m -> 15:45)', await post('/book', cust({ name: 'Priya Shah', phone: '555-201-1003', pickup: '5 Lake Rd', dropoff: 'Regional Airport', passengers: '3', trip: 'airport', date: ymd(tom), time: '14:00', notes: '3 suitcases, flight at 17:30' })), 302);
  log('OVERLAP Tomorrow 15:00 standard inside airport run rejected', await post('/book', cust({ name: 'Bad Long', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', date: ymd(tom), time: '15:00' })), 409);
  log('OVERLAP Tomorrow 13:00 airport run (runs into 14:00 ride) rejected', await post('/book', cust({ name: 'Bad Long2', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', trip: 'airport', date: ymd(tom), time: '13:00' })), 409);
  log('book day+2 08:00 custom 50 min', await post('/book', cust({ name: 'Sam Green', phone: '555-201-1004', pickup: 'Riverside Mall', dropoff: 'County Hospital', trip: 'custom', customMinutes: '50', date: ymd(d2), time: '08:00' })), 302);
  log('too-soon booking (today, 30 min ahead) rejected', await post('/book', cust({ name: 'Too Soon', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', date: ymd(today), time: '21:30' })), 400);
  log('driver phone-in today 19:00 (confirmed)', await post('/driver/booking', cust({ name: 'Walk-up Wendy', phone: '555-201-1005', pickup: 'Main & 1st', dropoff: 'Pier 9', date: ymd(today), time: '19:00' }), { cookie }), 302);
  log('driver blocks off day+1 12:00-13:00 (lunch)', await post('/driver/block', { date: ymd(tom), startTime: '12:00', endDate: ymd(tom), endTime: '13:00', driver: '', reason: 'Lunch break' }, { cookie }), 302);
  log('OVERLAP into the lunch block (Tomorrow 12:30) rejected', await post('/book', cust({ name: 'Bad Block', phone: '555-000-0000', pickup: 'A St', dropoff: 'B St', date: ymd(tom), time: '12:30' })), 409);
  console.log(out.join('\n'));
  // direct DB: flag as sample data
  const Database = require('better-sqlite3');
  const db = new Database(__dirname + '/../data/bookings.db'); db.exec('UPDATE bookings SET sample=1'); console.log('bookings now:', db.prepare('SELECT COUNT(*) c FROM bookings').get().c);
})();
