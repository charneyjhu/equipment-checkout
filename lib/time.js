// All reservation times are stored as local wall-clock strings "YYYY-MM-DD HH:MM"
// (in the server's TZ, America/New_York by default). They sort and compare correctly
// as plain strings, and match what <input type="datetime-local"> produces.

const pad = (n) => String(n).padStart(2, '0');

function dateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toStore(d) {
  return `${dateStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parse(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return isNaN(d) ? null : d;
}

function now() {
  return toStore(new Date());
}

// For value="" on datetime-local inputs
function toInput(s) {
  return s ? String(s).replace(' ', 'T').slice(0, 16) : '';
}

function fmt(s) {
  const d = parse(s);
  if (!d) return s || '';
  return d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function fmtDate(d) {
  const x = typeof d === 'string' ? new Date(d + 'T00:00') : d;
  return x.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// "14:30" -> "2:30 PM"
function fmtTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`;
}

module.exports = { pad, dateStr, toStore, parse, now, toInput, fmt, fmtDate, fmtTime };
