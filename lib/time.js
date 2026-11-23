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

// h24: true for 24-hour clock (a per-user preference), false/undefined for AM/PM.
function fmt(s, h24) {
  const d = parse(s);
  if (!d) return s || '';
  const date = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${date}, ${fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, h24)}`;
}

function fmtDate(d) {
  const x = typeof d === 'string' ? new Date(d + 'T00:00') : d;
  return x.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// "14:30" -> "2:30 PM" (or "14:30" with h24)
function fmtTime(hhmm, h24) {
  if (!hhmm) return '';
  if (h24) return hhmm.slice(0, 5);
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`;
}

const SLOT_MINUTES = 15;

// All quarter-hour clock times in a day: ["00:00", "00:15", ... "23:45"]
function slots() {
  const out = [];
  for (let m = 0; m < 24 * 60; m += SLOT_MINUTES) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
}

// Date + time pickers submit <name>_date and <name>_clock; combine them into
// "YYYY-MM-DDTHH:MM". Falls back to a single <name> field. '' if incomplete.
function fromBody(body, name) {
  const d = body[`${name}_date`];
  const c = body[`${name}_clock`];
  if (d === undefined && c === undefined) return body[name] || '';
  return d && c ? `${d}T${c}` : '';
}

const onSlot = (d) => d.getMinutes() % SLOT_MINUTES === 0;

module.exports = { pad, dateStr, toStore, parse, now, toInput, fmt, fmtDate, fmtTime, slots, fromBody, onSlot, SLOT_MINUTES };
