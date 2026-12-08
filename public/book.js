(function () {
  var dateEl = document.getElementById('date');
  var slotsEl = document.getElementById('slots');
  var timeEl = document.getElementById('time');
  var form = document.getElementById('bookform');
  var tripEl = document.getElementById('trip');
  var customWrap = document.getElementById('customwrap');
  var customEl = document.getElementById('customMinutes');
  function render(data) {
    slotsEl.innerHTML = '';
    if (data.closed) { slotsEl.innerHTML = '<p class="hint">We\'re closed that day — please pick another date.</p>'; return; }
    if (!data.slots.length) { slotsEl.innerHTML = '<p class="hint">No times left on this day — try another date, or call us.</p>'; return; }
    var sel = timeEl.value;
    data.slots.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'slot' + (s.value === sel ? ' on' : '');
      b.textContent = s.label; b.setAttribute('aria-pressed', s.value === sel);
      b.onclick = function () {
        timeEl.value = s.value;
        slotsEl.querySelectorAll('.slot').forEach(function (x) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
        b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
      };
      slotsEl.appendChild(b);
    });
    if (!data.slots.some(function (s) { return s.value === sel; })) timeEl.value = '';
  }
  function load() {
    if (!dateEl.value) return;
    slotsEl.innerHTML = '<p class="hint">Checking times…</p>';
    if (tripEl.value === 'custom' && !(parseInt(customEl.value, 10) >= 5)) { slotsEl.innerHTML = '<p class="hint">Enter your estimated trip length to see times.</p>'; return; }
    fetch('/api/slots?date=' + encodeURIComponent(dateEl.value) + '&trip=' + encodeURIComponent(tripEl.value) + '&minutes=' + encodeURIComponent(customEl.value))
      .then(function (r) { return r.json(); }).then(function (d) { if (d.error) { slotsEl.textContent = d.error; } else render(d); })
      .catch(function () { slotsEl.innerHTML = '<p class="hint">Couldn\'t load times. Please retry.</p>'; });
  }
  function tripChanged() { customWrap.classList.toggle('hidden', tripEl.value !== 'custom'); load(); }
  tripEl.addEventListener('change', function () { timeEl.value = ''; tripChanged(); });
  var t; customEl.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { timeEl.value = ''; load(); }, 400); });
  dateEl.addEventListener('change', function () { timeEl.value = ''; load(); });
  form.addEventListener('submit', function (e) {
    if (!timeEl.value) { e.preventDefault(); slotsEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); slotsEl.insertAdjacentHTML('afterbegin', '<div class="err">Please choose a time.</div>'); }
  });
  if (dateEl.value) load();
})();
