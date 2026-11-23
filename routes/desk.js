// Today-at-the-desk view for workers/admins.
const express = require('express');
const time = require('../lib/time');
const { list } = require('../lib/reservations');
const { requireRole } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();
  const staffOnly = requireRole('admin', 'worker');

  router.get('/desk', staffOnly, (req, res) => {
    const d = new Date();
    const endOfToday = time.toStore(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59));
    const now = time.now();
    const byPickup = (a, b) => a.pickup_time.localeCompare(b.pickup_time);

    const pickups = list(db, "r.status = 'confirmed' AND r.pickup_time <= @end", { end: endOfToday }).sort(byPickup);
    const pending = list(db, "r.status = 'pending'").sort(byPickup);
    const out = list(db, "r.status = 'checked_out'")
      .sort((a, b) => a.return_time.localeCompare(b.return_time))
      .map((r) => ({ ...r, late: r.return_time < now, dueToday: r.return_time <= endOfToday }));

    res.render('desk/index', { title: 'Checkout desk', pickups, pending, out, now });
  });

  router.get('/desk/lookup', staffOnly, (req, res) => {
    const q = String(req.query.q || '').trim();
    const n = parseInt(q.replace('#', ''), 10);
    if (n && String(n) === q.replace('#', '')) return res.redirect(`/reservations/${n}`);
    res.redirect(`/reservations?status=all&q=${encodeURIComponent(q)}`);
  });

  router.get('/checkouts/history', staffOnly, (req, res) => res.redirect('/reservations?status=returned'));

  return router;
};
