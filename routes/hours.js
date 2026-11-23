// Checkout center hours: a calendar everyone can see, editable by admins.
const express = require('express');
const time = require('../lib/time');
const { requireAuth, requireRole, flash } = require('../middleware/auth');

const HHMM = /^([01]\d|2[0-3]):(00|15|30|45)$/; // quarter hours only
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

module.exports = function (db, { hours }) {
  const router = express.Router();
  const adminOnly = requireRole('admin');

  router.get('/hours', requireAuth, (req, res) => {
    const today = new Date();
    let year = today.getFullYear();
    let month = today.getMonth();
    const m = String(req.query.month || '').match(/^(\d{4})-(\d{2})$/);
    if (m) {
      year = +m[1];
      month = +m[2] - 1;
    }
    const prev = new Date(year, month - 1, 1);
    const next = new Date(year, month + 1, 1);
    const ym = (d) => `${d.getFullYear()}-${time.pad(d.getMonth() + 1)}`;

    res.render('hours/index', {
      title: 'Checkout center hours',
      weeks: hours.month(year, month),
      monthLabel: new Date(year, month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      prevMonth: ym(prev),
      nextMonth: ym(next),
      weekly: db.prepare('SELECT * FROM weekly_hours ORDER BY weekday').all(),
      exceptions: db
        .prepare('SELECT * FROM hours_exceptions WHERE end_date >= ? ORDER BY start_date')
        .all(time.dateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30))),
      WEEKDAYS,
    });
  });

  router.post('/hours/weekly', adminOnly, (req, res) => {
    const rows = [];
    for (let d = 0; d < 7; d++) {
      const open = req.body[`open_${d}`];
      const close = req.body[`close_${d}`];
      if (req.body[`closed_${d}`] || (!open && !close)) {
        rows.push([d, null, null]);
        continue;
      }
      if (!HHMM.test(open || '') || !HHMM.test(close || '') || open >= close) {
        flash(req, `${WEEKDAYS[d]}: enter an opening time before the closing time, or mark it closed.`, 'error');
        return res.redirect('/hours');
      }
      rows.push([d, open, close]);
    }
    const upsert = db.prepare('INSERT OR REPLACE INTO weekly_hours (weekday, open_time, close_time) VALUES (?, ?, ?)');
    db.transaction(() => rows.forEach((r) => upsert.run(...r)))();
    flash(req, 'Weekly hours saved.');
    res.redirect('/hours');
  });

  router.post('/hours/exceptions', adminOnly, (req, res) => {
    const { start_date, type, open_time, close_time } = req.body;
    const end_date = req.body.end_date || start_date;
    const note = (req.body.note || '').trim() || null;
    if (!DATE.test(start_date || '') || !DATE.test(end_date) || end_date < start_date) {
      flash(req, 'Choose a valid start date and an end date on or after it.', 'error');
      return res.redirect('/hours');
    }
    const closed = type !== 'hours';
    if (!closed && (!HHMM.test(open_time || '') || !HHMM.test(close_time || '') || open_time >= close_time)) {
      flash(req, 'For special hours, enter an opening time before the closing time.', 'error');
      return res.redirect('/hours');
    }
    db.prepare(
      'INSERT INTO hours_exceptions (start_date, end_date, closed, open_time, close_time, note) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(start_date, end_date, closed ? 1 : 0, closed ? null : open_time, closed ? null : close_time, note);
    flash(req, closed ? 'Closure added.' : 'Special hours added.');
    res.redirect(`/hours?month=${start_date.slice(0, 7)}`);
  });

  router.delete('/hours/exceptions/:id', adminOnly, (req, res) => {
    db.prepare('DELETE FROM hours_exceptions WHERE id = ?').run(req.params.id);
    flash(req, 'Removed.');
    res.redirect('/hours');
  });

  return router;
};
