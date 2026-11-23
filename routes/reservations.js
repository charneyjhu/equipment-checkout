const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();

  function hasOverlap(itemId, start, end, excludeReservationId) {
    const overlap = db
      .prepare(
        `SELECT 1 FROM reservations
         WHERE item_id = ? AND status IN ('pending','approved')
           AND id != COALESCE(?, -1)
           AND start_time < ? AND end_time > ?
         LIMIT 1`
      )
      .get(itemId, excludeReservationId || null, end, start);
    return !!overlap;
  }

  // ---- Create a reservation (user) ----
  router.post('/items/:itemId/reservations', requireAuth, (req, res) => {
    const itemId = Number(req.params.itemId);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });

    const { start_time, end_time, notes } = req.body;
    const renderErr = (error) => {
      const status = db.prepare('SELECT 1 FROM checkouts WHERE item_id = ? AND return_time IS NULL').get(itemId)
        ? 'checked_out'
        : 'available';
      const reservations = db
        .prepare(
          `SELECT r.*, u.name AS user_name FROM reservations r JOIN users u ON u.id = r.user_id
           WHERE r.item_id = ? AND r.status IN ('pending','approved') AND r.end_time >= datetime('now')
           ORDER BY r.start_time`
        )
        .all(itemId);
      const authorized = item.requires_authorization
        ? !!db.prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?').get(itemId, req.user.id)
        : true;
      return res.status(400).render('items/detail', {
        title: item.name,
        item,
        status,
        active: null,
        reservations,
        authorized,
        authorizedUsers: [],
        reservationError: error,
      });
    };

    if (item.requires_authorization) {
      const authorized = db
        .prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?')
        .get(itemId, req.user.id);
      if (!authorized && req.user.role === 'user') {
        return renderErr("You're not authorized to reserve this item. Ask an admin to grant access.");
      }
    }

    if (!start_time || !end_time || new Date(start_time) >= new Date(end_time)) {
      return renderErr('Please choose a valid start and end time.');
    }
    if (new Date(start_time) < new Date()) {
      return renderErr('Start time must be in the future.');
    }
    if (hasOverlap(itemId, start_time, end_time)) {
      return renderErr('That time range overlaps an existing reservation for this item.');
    }

    db.prepare(
      `INSERT INTO reservations (item_id, user_id, start_time, end_time, notes) VALUES (?, ?, ?, ?, ?)`
    ).run(itemId, req.user.id, start_time, end_time, notes || null);

    res.redirect(`/items/${itemId}`);
  });

  // ---- My reservations (user) ----
  router.get('/my/reservations', requireAuth, (req, res) => {
    const reservations = db
      .prepare(
        `SELECT r.*, i.name AS item_name FROM reservations r JOIN items i ON i.id = r.item_id
         WHERE r.user_id = ? ORDER BY r.start_time DESC`
      )
      .all(req.user.id);
    res.render('reservations/mine', { title: 'My reservations', reservations });
  });

  // ---- Queue for workers/admins ----
  router.get('/reservations/queue', requireRole('admin', 'worker'), (req, res) => {
    const pending = db
      .prepare(
        `SELECT r.*, i.name AS item_name, u.name AS user_name, u.email AS user_email
         FROM reservations r JOIN items i ON i.id = r.item_id JOIN users u ON u.id = r.user_id
         WHERE r.status = 'pending' ORDER BY r.start_time`
      )
      .all();
    const approved = db
      .prepare(
        `SELECT r.*, i.name AS item_name, u.name AS user_name, u.email AS user_email
         FROM reservations r JOIN items i ON i.id = r.item_id JOIN users u ON u.id = r.user_id
         WHERE r.status = 'approved' AND r.end_time >= datetime('now') ORDER BY r.start_time`
      )
      .all();
    res.render('reservations/queue', { title: 'Reservation queue', pending, approved });
  });

  router.post('/reservations/:id/approve', requireRole('admin', 'worker'), (req, res) => {
    db.prepare(
      `UPDATE reservations SET status = 'approved', decided_by = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'`
    ).run(req.user.id, req.params.id);
    res.redirect(req.get('Referer') || '/reservations/queue');
  });

  router.post('/reservations/:id/deny', requireRole('admin', 'worker'), (req, res) => {
    db.prepare(
      `UPDATE reservations SET status = 'denied', decided_by = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'`
    ).run(req.user.id, req.params.id);
    res.redirect(req.get('Referer') || '/reservations/queue');
  });

  router.post('/reservations/:id/cancel', requireAuth, (req, res) => {
    const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(req.params.id);
    if (!reservation) return res.status(404).render('error', { title: 'Not found', message: 'Reservation not found.' });
    const canCancel = reservation.user_id === req.user.id || ['admin', 'worker'].includes(req.user.role);
    if (!canCancel) return res.status(403).render('error', { title: 'Access denied', message: 'Not your reservation.' });

    db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(req.params.id);
    res.redirect(req.get('Referer') || '/my/reservations');
  });

  return router;
};
