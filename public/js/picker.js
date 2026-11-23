// Date + time pickers: limit the time list to quarter hours within the chosen
// day's open hours, and show when items will be due. Mirrors lib/hours.js.
(function () {
  const cfg = window.PCM_PICKER;
  if (!cfg) return;

  const pad = (n) => String(n).padStart(2, '0');
  const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const clock = (hhmm) => {
    if (cfg.h24) return hhmm;
    const [h, m] = hhmm.split(':').map(Number);
    return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
  };
  const fmt = (d) =>
    `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
  const at = (day, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m); };

  const ALL = [];
  for (let m = 0; m < 24 * 60; m += 15) ALL.push(fromMin(m));

  function allowedSlots(date, mode) {
    if (cfg.staff || !date || !(date in cfg.sessions)) return { slots: ALL };
    const s = cfg.sessions[date];
    if (!s) return { slots: [], closed: true };
    // Pickups end 15 minutes before closing; returns are allowed right up to closing.
    const lo = toMin(s[0]);
    const hi = toMin(s[1]) - (mode === 'pickup' ? 15 : 0);
    return { slots: ALL.filter((x) => toMin(x) >= lo && toMin(x) <= hi) };
  }

  function rebuild(wrap) {
    const date = wrap.querySelector('input[type=date]').value;
    const sel = wrap.querySelector('select');
    const current = sel.value;
    const { slots, closed } = allowedSlots(date, wrap.dataset.mode);
    sel.length = 1;
    sel.options[0].textContent = closed ? 'Closed this day' : wrap.dataset.blank;
    slots.forEach((s) => sel.add(new Option(clock(s), s, false, s === current)));
    if (!slots.includes(current)) sel.value = '';
  }

  // Due = pickup + loan period; if that's while closed, the next opening time.
  function dueFor(pickup) {
    const limit = new Date(pickup.getTime() + cfg.loanHours * 3600 * 1000);
    for (let i = 0; i < 200; i++) {
      const day = new Date(limit.getFullYear(), limit.getMonth(), limit.getDate() + i);
      const key = dateKey(day);
      if (!(key in cfg.sessions)) return null;
      const s = cfg.sessions[key];
      if (!s) continue;
      const open = at(day, s[0]);
      const close = at(day, s[1]);
      if (close < limit) continue;
      return limit >= open ? limit : open;
    }
    return null;
  }

  function updateDue() {
    const out = document.querySelector('[data-due]');
    const pickupWrap = document.querySelector('.dt[data-mode=pickup]');
    if (!out || !pickupWrap || !cfg.loanHours) return;
    const d = pickupWrap.querySelector('input[type=date]').value;
    const c = pickupWrap.querySelector('select').value;
    if (!d || !c) {
      out.textContent = 'Choose a pickup time to see when everything is due back.';
      return;
    }
    const due = dueFor(new Date(`${d}T${c}`));
    out.innerHTML = '';
    if (!due) return;
    out.append('Due back by ');
    const strong = document.createElement('strong');
    strong.textContent = fmt(due);
    out.append(strong);
    const returnWrap = document.querySelector('.dt[data-mode=return]');
    if (returnWrap && !returnWrap.querySelector('select').value) {
      out.append(' (leave return time on "Due time" to keep items until then)');
    }
  }

  document.querySelectorAll('.dt').forEach((wrap) => {
    wrap.querySelector('input[type=date]').addEventListener('change', () => { rebuild(wrap); updateDue(); });
    wrap.querySelector('select').addEventListener('change', updateDue);
    rebuild(wrap);
  });
  updateDue();
})();
