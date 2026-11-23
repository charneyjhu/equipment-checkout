const express = require('express');
const { requireRole } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();

  // ---- Worker desk home ----
  router.get('/desk', requireRole('admin', 'worker'), (req, res) => {
    const outNow = db
      .prepare(
        `SELECT c.*, i.name AS item_name, i.asset_tag, u.name AS borrower_name
         FROM checkouts c JOIN items i ON i.id = c.item_id JOIN users u ON u.id = c.user_id
         WHERE c.return_time IS NULL ORDER BY c.due_time`
      )
      .all();

    const availableItems = db
      .prepare(
        `SELECT i.*, c.name AS category_name FROM items i LEFT JOIN categories c ON c.id = i.category_id
         WHERE i.status = 'available'
           AND i.id NOT IN (SELECT item_id FROM checkouts WHERE return_time IS NULL)
         ORDER BY i.name`
      )
      .all();

    const dueForFulfillment = db
      .prepare(
        `SELECT r.*, i.name AS item_name, u.name AS user_name, u.id AS user_id
         FROM reservations r JOIN items i ON i.id = r.item_id JOIN users u ON u.id = r.user_id
         WHERE r.status = 'approved' AND r.start_time <= datetime('now', '+1 day')
           AND r.end_time >= datetime('now')
         ORDER BY r.start_time`
      )
      .all();

    res.render('worker/desk', { title: 'Checkout desk', outNow, availableItems, dueForFulfillment });
  });

  // ---- Check an item out to a user ----
  router.post('/checkouts', requireRole('admin', 'worker'), (req, res) => {
    const { item_id, user_email, reservation_id, condition_out } = req.body;

    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(item_id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });

    const alreadyOut = db
      .prepare('SELECT 1 FROM checkouts WHERE item_id = ? AND return_time IS NULL')
      .get(item_id);
    if (alreadyOut) {
      return res.status(400).render('error', { title: 'Already checked out', message: 'That item is already checked out.' });
    }

    const borrower = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get((user_email || '').trim().toLowerCase());
    if (!borrower) {
      return res.status(400).render('error', { title: 'Unknown user', message: 'No account found for that email.' });
    }

    if (item.requires_authorization) {
      const authorized = db
        .prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?')
        .get(item.id, borrower.id);
      if (!authorized) {
        return res.status(403).render('error', {
          title: 'Not authorized',
          message: `${borrower.name} is not authorized to borrow this item. An admin can grant access from the item page.`,
        });
      }
    }

    const dueTime = `datetime('now', '+${item.loan_period_hours} hours')`;
    db.prepare(
      `INSERT INTO checkouts (item_id, user_id, reservation_id, checked_out_by, due_time, condition_out)
       VALUES (?, ?, ?, ?, ${dueTime}, ?)`
    ).run(item.id, borrower.id, reservation_id || null, req.user.id, condition_out || null);

    db.prepare("UPDATE items SET status = 'checked_out' WHERE id = ?").run(item.id);

    if (reservation_id) {
      db.prepare("UPDATE reservations SET status = 'fulfilled' WHERE id = ?").run(reservation_id);
    }

    res.redirect('/desk');
  });

  // ---- Check an item back in ----
  router.post('/checkouts/:id/checkin', requireRole('admin', 'worker'), (req, res) => {
    const checkout = db.prepare('SELECT * FROM checkouts WHERE id = ?').get(req.params.id);
    if (!checkout) return res.status(404).render('error', { title: 'Not found', message: 'Checkout record not found.' });

    db.prepare(
      `UPDATE checkouts SET return_time = datetime('now'), checked_in_by = ?, condition_in = ? WHERE id = ?`
    ).run(req.user.id, req.body.condition_in || null, checkout.id);

    db.prepare("UPDATE items SET status = 'available' WHERE id = ?").run(checkout.item_id);

    res.redirect('/desk');
  });

  // ---- Borrowing history for an item or user (admin/worker) ----
  router.get('/checkouts/history', requireRole('admin', 'worker'), (req, res) => {
    const history = db
      .prepare(
        `SELECT c.*, i.name AS item_name, u.name AS borrower_name
         FROM checkouts c JOIN items i ON i.id = c.item_id JOIN users u ON u.id = c.user_id
         ORDER BY c.checkout_time DESC LIMIT 200`
      )
      .all();
    res.render('worker/history', { title: 'Checkout history', history });
  });

  return router;
};
