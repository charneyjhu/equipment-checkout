// Background jobs run inside the web process.
const time = require('./time');
const notify = require('./notify');

const LATE_GRACE_MINUTES = 15;

module.exports = function startJobs(db) {
  function checkLate() {
    try {
      const cutoff = time.toStore(new Date(Date.now() - LATE_GRACE_MINUTES * 60 * 1000));
      const rows = db
        .prepare(
          "SELECT id FROM reservations WHERE status = 'checked_out' AND late_notified_at IS NULL AND return_time < ?"
        )
        .all(cutoff);
      for (const { id } of rows) {
        db.prepare('UPDATE reservations SET late_notified_at = ? WHERE id = ?').run(time.now(), id);
        notify.reservation(db, id, 'late');
      }
    } catch (e) {
      console.error('[late check failed]', e);
    }
  }
  checkLate();
  setInterval(checkLate, 60 * 1000).unref();
};
