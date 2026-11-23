// Checkout center open/closed schedule: a weekly pattern plus date-range exceptions
// (holiday closures or special hours). An exception covering a date overrides the
// weekly pattern for that whole day.
const time = require('./time');

module.exports = function (db) {
  const exceptionStmt = db.prepare(
    'SELECT * FROM hours_exceptions WHERE start_date <= ? AND end_date >= ? ORDER BY id DESC LIMIT 1'
  );
  const weeklyStmt = db.prepare('SELECT * FROM weekly_hours WHERE weekday = ?');

  function at(day, hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
  }

  // Opening session for the calendar day containing `day`.
  function sessionOn(day) {
    const ds = time.dateStr(day);
    const ex = exceptionStmt.get(ds, ds);
    let open;
    let close;
    if (ex) {
      if (ex.closed) return { closed: true, exception: true, note: ex.note };
      open = ex.open_time;
      close = ex.close_time;
    } else {
      const w = weeklyStmt.get(day.getDay());
      if (!w || !w.open_time || !w.close_time) return { closed: true, exception: false, note: null };
      open = w.open_time;
      close = w.close_time;
    }
    return {
      closed: false,
      open,
      close,
      openAt: at(day, open),
      closeAt: at(day, close),
      exception: !!ex,
      note: ex ? ex.note : null,
    };
  }

  function isOpenAt(d) {
    const s = sessionOn(d);
    return !s.closed && d >= s.openAt && d <= s.closeAt;
  }

  // The first open session that hasn't ended yet at moment `d`.
  function nextSession(d, maxDays = 120) {
    for (let i = 0; i < maxDays; i++) {
      const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
      const s = sessionOn(day);
      if (!s.closed && s.closeAt > d) return s;
    }
    return null;
  }

  // Due time: pickup + loan period. If that moment falls while the center is
  // closed, it's due when the center next opens.
  function latestReturn(pickup, loanHours) {
    const limit = new Date(pickup.getTime() + loanHours * 3600 * 1000);
    if (isOpenAt(limit)) return limit;
    const s = nextSession(limit);
    return s ? (s.openAt > limit ? s.openAt : limit) : limit;
  }

  // { "YYYY-MM-DD": ["HH:MM", "HH:MM"] | null } for the next `days` days, used by
  // the browser-side time pickers and due-time preview.
  function sessionMap(days = 200) {
    const t = new Date();
    const map = {};
    for (let i = -1; i < days; i++) {
      const day = new Date(t.getFullYear(), t.getMonth(), t.getDate() + i);
      const s = sessionOn(day);
      map[time.dateStr(day)] = s.closed ? null : [s.open, s.close];
    }
    return map;
  }

  function upcoming(days = 14) {
    const t = new Date();
    const out = [];
    for (let i = 0; i < days; i++) {
      const day = new Date(t.getFullYear(), t.getMonth(), t.getDate() + i);
      out.push({ date: time.dateStr(day), ...sessionOn(day) });
    }
    return out;
  }

  // Calendar grid for a month (monthIdx is 0-based): array of weeks, each 7 cells.
  function month(year, monthIdx) {
    const first = new Date(year, monthIdx, 1);
    const days = new Date(year, monthIdx + 1, 0).getDate();
    const today = time.dateStr(new Date());
    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push(null);
    for (let d = 1; d <= days; d++) {
      const day = new Date(year, monthIdx, d);
      const date = time.dateStr(day);
      cells.push({ day: d, date, isToday: date === today, isPast: date < today, ...sessionOn(day) });
    }
    while (cells.length % 7) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  }

  return { sessionOn, isOpenAt, nextSession, latestReturn, sessionMap, upcoming, month };
};
