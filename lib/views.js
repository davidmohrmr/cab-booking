const { fmtTime, fmtDate, fmtDateShort } = require('./time');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(cfg, title, body, { dash = false, refresh = false } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(cfg.businessName)}</title>
${refresh ? '<meta http-equiv="refresh" content="90">' : ''}
<link rel="stylesheet" href="/style.css">
</head><body class="${dash ? 'dash' : ''}">
<header class="top"><div class="wrap"><a class="brand" href="${dash ? '/driver' : '/'}"><span class="logo">🚕</span> ${esc(cfg.businessName)}</a>
${dash ? '<nav class="nav"><a href="/driver">Rides</a><a href="/driver/settings">Settings</a><form method="post" action="/driver/logout"><button class="link">Log out</button></form></nav>' : `<a class="call" href="tel:${esc(cfg.businessPhone.replace(/[^\d+]/g, ''))}">📞 ${esc(cfg.businessPhone)}</a>`}
</div></header>
<main class="wrap">${body}</main>
<footer class="wrap foot">${dash ? '' : `${esc(cfg.businessName)} · ${esc(cfg.serviceArea)}`}</footer>
</body></html>`;
}

function bookingPage(cfg, { values = {}, errors = {}, message = '', minDate, maxDate }) {
  const v = (k) => esc(values[k] ?? '');
  const err = (k) => (errors[k] ? `<div class="err">${esc(errors[k])}</div>` : '');
  const pax = Array.from({ length: cfg.maxPassengers }, (_, i) => i + 1)
    .map((n) => `<option value="${n}"${String(values.passengers || 1) === String(n) ? ' selected' : ''}>${n}</option>`).join('');
  const sel = values.trip || cfg.defaultTripType;
  const tripOpts = cfg.tripTypes.map((t) => `<option value="${esc(t.key)}"${sel === t.key ? ' selected' : ''}>${esc(t.label)} (about ${t.minutes} min)</option>`).join('')
    + (cfg.allowCustomLength ? `<option value="custom"${sel === 'custom' ? ' selected' : ''}>Other — I'll enter the length</option>` : '');
  return layout(cfg, 'Book a ride', `
<section class="hero"><h1>Book your ride</h1>
<p>Pick a time that suits you and we'll be there. Serving ${esc(cfg.serviceArea)}.</p></section>
${message ? `<div class="alert">${esc(message)}</div>` : ''}
<form id="bookform" class="card" method="post" action="/book" novalidate>
  <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <h2>1 · Your trip</h2>
  <label>Type of trip
    <select name="trip" id="trip">${tripOpts}</select>
  </label>
  ${err('trip')}
  <div id="customwrap" class="${values.trip === 'custom' ? '' : 'hidden'}">
    <label>Estimated trip length (minutes)<input name="customMinutes" id="customMinutes" type="number" inputmode="numeric" min="5" max="${cfg.maxCustomMinutes}" value="${v('customMinutes')}" placeholder="e.g. 45"></label>
    ${err('custom')}
  </div>
  <h2>2 · When</h2>
  <label>Date
    <input type="date" name="date" id="date" min="${minDate}" max="${maxDate}" value="${v('date')}" required>
  </label>
  ${err('time')}
  <div id="slots" class="slots" aria-live="polite" data-selected="${v('time')}"><p class="hint">Choose a date to see available times.</p></div>
  <input type="hidden" name="time" id="time" value="${v('time')}">
  <noscript><label>Time (24h, e.g. 14:30)<input name="time" value="${v('time')}"></label></noscript>

  <h2>3 · Where</h2>
  <label>Pickup address<input name="pickup" value="${v('pickup')}" autocomplete="street-address" required maxlength="200" placeholder="123 Main St">${err('pickup')}</label>
  <label>Drop-off address<input name="dropoff" value="${v('dropoff')}" required maxlength="200" placeholder="Airport, hotel, etc.">${err('dropoff')}</label>
  <label>Passengers<select name="passengers">${pax}</select>${err('passengers')}</label>

  <h2>4 · About you</h2>
  <label>Your name<input name="name" value="${v('name')}" autocomplete="name" required maxlength="80">${err('name')}</label>
  <label>Phone number<input name="phone" type="tel" value="${v('phone')}" autocomplete="tel" inputmode="tel" required maxlength="30" placeholder="(555) 123-4567">${err('phone')}</label>
  <label>Email <span class="opt">(optional)</span><input name="email" type="email" value="${v('email')}" autocomplete="email" maxlength="120">${err('email')}</label>
  <label>Notes <span class="opt">(optional)</span><textarea name="notes" rows="3" maxlength="500" placeholder="Luggage, child seat, flight number…">${v('notes')}</textarea></label>

  <button class="btn" type="submit" id="submitbtn">Request booking</button>
  <p class="hint small">Longer trips reserve more time, so fewer start times may show. Need a ride sooner than ${cfg.minAdvanceMinutes >= 60 ? cfg.minAdvanceMinutes / 60 + ' hr' : cfg.minAdvanceMinutes + ' min'}? Call ${esc(cfg.businessPhone)}.</p>
</form>
<script src="/book.js"></script>`);
}

function confirmationPage(cfg, b) {
  const status = { pending: 'Requested — we\'ll confirm shortly', confirmed: 'Confirmed ✅', done: 'Completed', cancelled: 'Cancelled' }[b.status];
  return layout(cfg, 'Booking ' + b.ref, `
<section class="card center">
  <div class="tick">${b.status === 'cancelled' ? '✖' : '✓'}</div>
  <h1>${b.status === 'cancelled' ? 'Booking cancelled' : 'You\'re booked in!'}</h1>
  <p class="ref-label">Your booking reference</p>
  <div class="ref">${esc(b.ref)}</div>
  <p class="status">${esc(status)}</p>
  <dl class="details">
    <dt>When</dt><dd>${esc(fmtDate(b.date))}<br><strong>${esc(fmtTime(b.time))}</strong></dd>
    <dt>Pickup</dt><dd>${esc(b.pickup)}</dd>
    <dt>Drop-off</dt><dd>${esc(b.dropoff)}</dd>
    <dt>Trip</dt><dd>${esc(b.trip_label || '')} · about ${b.duration_min} min</dd>
    <dt>Passengers</dt><dd>${b.passengers}</dd>
    <dt>Name</dt><dd>${esc(b.name)}</dd>
    ${b.notes ? `<dt>Notes</dt><dd>${esc(b.notes)}</dd>` : ''}
  </dl>
  <p class="hint">Save this page or your reference. To change or cancel, call <a href="tel:${esc(cfg.businessPhone.replace(/[^\d+]/g, ''))}">${esc(cfg.businessPhone)}</a> and quote the reference.</p>
  <a class="btn secondary" href="/">Book another ride</a>
</section>`);
}

function loginPage(cfg, error) {
  return layout(cfg, 'Driver login', `
<form class="card narrow" method="post" action="/driver/login">
  <h1>Driver login</h1>
  ${error ? `<div class="alert bad">${esc(error)}</div>` : ''}
  <label>Password<input type="password" name="password" autofocus required autocomplete="current-password"></label>
  <button class="btn">Log in</button>
</form>`, { dash: false });
}

function dashboardPage(cfg, d) {
  const { today, todayRides, upcomingByDay, blocks, msg, nowText, pendingCount, minDate, recentPast } = d;
  const actions = (b) => {
    const f = (a, label, cls) => `<form method="post" action="/driver/booking/${b.id}/${a}"><button class="sm ${cls}">${label}</button></form>`;
    if (b.status === 'pending') return f('confirm', 'Confirm', 'ok') + f('done', 'Done', '') + f('cancel', 'Cancel', 'bad');
    if (b.status === 'confirmed') return f('done', 'Mark done', 'ok') + f('cancel', 'Cancel', 'bad');
    if (b.status === 'cancelled') return f('restore', 'Restore', '');
    return '';
  };
  const ride = (b, showDate) => `
<article class="ride st-${b.status}">
  <div class="rt"><strong>${showDate ? esc(fmtDateShort(b.date)) + ' · ' : ''}${esc(fmtTime(b.time))}</strong>
    <span class="pill ${b.status}">${b.status}</span>${b.source === 'driver' ? '<span class="pill">phone-in</span>' : ''}${b.sample ? '<span class="pill">sample</span>' : ''}</div>
  <div class="rr">${esc(b.pickup)} <span class="arrow">→</span> ${esc(b.dropoff)}</div>
  <div class="rm">${esc(b.trip_label || '')} · ~${b.duration_min} min (held till ${esc(fmtTime(b.end_time))}) · ${b.passengers} pax</div>
  <div class="rm">${esc(b.name)} · <a href="tel:${esc(b.phone.replace(/[^\d+]/g, ''))}">${esc(b.phone)}</a> · <span class="refs">${esc(b.ref)}</span></div>
  ${b.notes ? `<div class="rn">📝 ${esc(b.notes)}</div>` : ''}
  <div class="acts">${actions(b)}</div>
</article>`;
  const day = (title, rides) => `<h3>${esc(title)}</h3>${rides.map((b) => ride(b, false)).join('')}`;
  const slotOpts = (sel) => { let o = ''; for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45]) { const t = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); o += `<option value="${t}"${t === sel ? ' selected' : ''}>${fmtTime(t)}</option>`; } return o; };
  const drvOpts = cfg.driverCount > 1
    ? `<label>Who's off<select name="driver"><option value="">All drivers</option>${cfg.drivers.map((n) => `<option>${esc(n)}</option>`).join('')}</select></label>`
    : '<input type="hidden" name="driver" value="">';
  const tripSel = cfg.tripTypes.map((t) => `<option value="${esc(t.key)}"${t.key === cfg.defaultTripType ? ' selected' : ''}>${esc(t.label)} (${t.minutes} min)</option>`).join('')
    + '<option value="custom">Custom length…</option>';
  return layout(cfg, 'Driver dashboard', `
<h1>Today <span class="sub">${esc(nowText)}</span></h1>
${msg ? `<div class="alert">${esc(msg)}</div>` : ''}
${pendingCount ? `<div class="alert warn">${pendingCount} ride${pendingCount > 1 ? 's' : ''} waiting for your confirmation</div>` : ''}
<section>${todayRides.length ? todayRides.map((b) => ride(b, false)).join('') : '<p class="empty card">No rides today.</p>'}</section>

<h2>Upcoming</h2>
<section>${upcomingByDay.length ? upcomingByDay.map(([dt, rs]) => day(fmtDate(dt), rs)).join('') : '<p class="empty card">Nothing booked yet.</p>'}</section>

<h2>Blocked-off times</h2>
<section>${blocks.length ? blocks.map((b) => `
<article class="ride block"><div class="rt"><strong>${esc(fmtDateShort(b.s.date))} ${esc(fmtTime(b.s.time))} → ${b.s.date !== b.e.date ? esc(fmtDateShort(b.e.date)) + ' ' : ''}${esc(fmtTime(b.e.time))}</strong>
<span class="pill">${b.driver ? esc(b.driver) + ' off' : 'all drivers'}</span></div>
<div class="rm">${esc(b.reason || 'Blocked')}</div>
<div class="acts"><form method="post" action="/driver/block/${b.id}/delete"><button class="sm bad">Remove</button></form></div></article>`).join('') : '<p class="empty card">No blocks.</p>'}</section>

<details class="card" ${blocks.length ? '' : 'open'}><summary>➕ Block off time (personal time, break, car service)</summary>
<form method="post" action="/driver/block" class="grid">
  <label>Start date<input type="date" name="date" value="${today}" min="${minDate}" required></label>
  <label>Start time<select name="startTime">${slotOpts('09:00')}</select></label>
  <label>End date<input type="date" name="endDate" value="${today}" min="${minDate}" required></label>
  <label>End time<select name="endTime">${slotOpts('10:00')}</select></label>
  ${drvOpts}
  <label>Reason<input name="reason" maxlength="120" placeholder="Lunch, doctor, maintenance…"></label>
  <button class="btn">Block this time</button>
</form></details>

<details class="card"><summary>📞 Add a phone-in ride</summary>
<p class="hint small">Uses the same double-booking check with the trip's real length. Notice and hours limits are skipped for you.</p>
<form method="post" action="/driver/booking" class="grid">
  <label>Date<input type="date" name="date" value="${today}" required></label>
  <label>Time<select name="time">${slotOpts('09:00')}</select></label>
  <label>Name<input name="name" required maxlength="80"></label>
  <label>Phone<input name="phone" type="tel" required maxlength="30"></label>
  <label>Pickup<input name="pickup" required maxlength="200"></label>
  <label>Drop-off<input name="dropoff" required maxlength="200"></label>
  <label>Passengers<input name="passengers" type="number" min="1" max="${cfg.maxPassengers}" value="1"></label>
  <label>Trip type<select name="trip">${tripSel}</select></label>
  <label>Custom minutes <span class="opt">(if custom)</span><input name="customMinutes" type="number" min="5" max="720"></label>
  <label>Notes<input name="notes" maxlength="500"></label>
  <button class="btn">Add ride</button>
</form></details>

${recentPast.length ? `<h2>Recent / past</h2><section>${recentPast.map((b) => ride(b, true)).join('')}</section>` : ''}
`, { dash: true, refresh: true });
}



const DAYNAMES = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
function settingsPage(cfg, { values, errors = [], msg = '' }) {
  const c = values || cfg;
  const v = (x) => esc(x ?? '');
  const hoursRows = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => {
    const h = c.hours[d];
    return `<div class="hrow"><span class="dn">${DAYNAMES[d]}</span>
      <label class="chk"><input type="checkbox" name="open_${d}" ${h ? 'checked' : ''}> Open</label>
      <input type="time" name="open_time_${d}" value="${h ? h.open : '08:00'}" aria-label="${DAYNAMES[d]} opens">
      <span>to</span>
      <input type="time" name="close_time_${d}" value="${h ? h.close : '20:00'}" aria-label="${DAYNAMES[d]} closes"></div>`;
  }).join('');
  const trips = c.tripTypes.concat(Array.from({ length: Math.max(0, 6 - c.tripTypes.length) }, () => ({ label: '', minutes: '' })));
  const tripRows = trips.map((t, i) => `<div class="trow"><input type="hidden" name="trip_key_${i}" value="${v(t.key)}">
      <input name="trip_label_${i}" value="${v(t.label)}" maxlength="40" placeholder="Trip name" aria-label="Trip name ${i + 1}">
      <input name="trip_min_${i}" type="number" inputmode="numeric" min="5" max="720" value="${v(t.minutes)}" placeholder="min" aria-label="Minutes ${i + 1}"></div>`).join('');
  const defOpts = c.tripTypes.map((t) => `<option value="${esc(t.key)}"${t.key === c.defaultTripType ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
  return layout(cfg, 'Settings', `
<h1>Settings</h1>
<p class="hint">Changes apply right away to new bookings. Rides already booked keep their original length.</p>
${msg ? `<div class="alert">${esc(msg)}</div>` : ''}
${errors.length ? `<div class="alert bad"><strong>Not saved — please fix:</strong><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
<form method="post" action="/driver/settings" class="card">
  <h2>Business</h2>
  <label>Business name<input name="businessName" value="${v(c.businessName)}" required maxlength="80"></label>
  <label>Phone shown to customers<input name="businessPhone" type="tel" value="${v(c.businessPhone)}" required maxlength="30"></label>
  <label>Service area<input name="serviceArea" value="${v(c.serviceArea)}" maxlength="200"></label>
  <label>Time zone <span class="opt">(e.g. America/Chicago)</span><input name="timezone" value="${v(c.timezone)}" required maxlength="60"></label>

  <h2>Drivers</h2>
  <label>Driver names <span class="opt">(one per line — the number of names is how many rides can run at the same time)</span>
    <textarea name="drivers" rows="3" required>${v((c.drivers || []).join('\n'))}</textarea></label>

  <h2>Business hours</h2>
  <p class="hint small">Customers can book a ride that <em>starts</em> between open and close.</p>
  <div class="hours">${hoursRows}</div>
  <label>Offer start times every
    <select name="slotStepMinutes">${[10, 15, 20, 30, 60].map((n) => `<option value="${n}"${c.slotStepMinutes === n ? ' selected' : ''}>${n} minutes</option>`).join('')}</select></label>

  <h2>Trip lengths</h2>
  <p class="hint small">Customers pick one of these. A ride holds a driver for the trip length <em>plus</em> the buffer. Leave a row blank to remove it.</p>
  ${tripRows}
  <label>Pre-selected trip type<select name="defaultTripType">${defOpts}</select></label>
  <label class="chk"><input type="checkbox" name="allowCustomLength" ${c.allowCustomLength ? 'checked' : ''}> Let customers enter their own estimated trip length</label>
  <label>Longest custom trip (minutes)<input name="maxCustomMinutes" type="number" min="10" max="720" value="${v(c.maxCustomMinutes)}"></label>
  <label>Buffer after every ride (minutes)<input name="bufferMinutes" type="number" min="0" max="240" value="${v(c.bufferMinutes)}"></label>

  <h2>Booking rules</h2>
  <label>Minimum advance notice (minutes)<input name="minAdvanceMinutes" type="number" min="0" value="${v(c.minAdvanceMinutes)}"></label>
  <label>How far ahead customers can book (days)<input name="maxAdvanceDays" type="number" min="1" max="365" value="${v(c.maxAdvanceDays)}"></label>
  <label>Max passengers per ride<input name="maxPassengers" type="number" min="1" max="12" value="${v(c.maxPassengers)}"></label>

  <button class="btn">Save settings</button>
</form>
<form method="post" action="/driver/settings/reset" onsubmit="return confirm('Reset all settings to the factory defaults? Bookings are not affected.')"><button class="sm bad">Reset settings to defaults</button></form>
`, { dash: true });
}
module.exports = { layout, bookingPage, confirmationPage, loginPage, dashboardPage, settingsPage, esc };
