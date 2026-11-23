const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();

  // Is this item currently checked out (no return_time yet)?
  function currentCheckout(itemId) {
    return db
      .prepare(
        `SELECT c.*, u.name AS borrower_name
         FROM checkouts c JOIN users u ON u.id = c.user_id
         WHERE c.item_id = ? AND c.return_time IS NULL`
      )
      .get(itemId);
  }

  function upcomingReservations(itemId) {
    return db
      .prepare(
        `SELECT r.*, u.name AS user_name
         FROM reservations r JOIN users u ON u.id = r.user_id
         WHERE r.item_id = ? AND r.status IN ('pending','approved')
           AND r.end_time >= datetime('now')
         ORDER BY r.start_time ASC`
      )
      .all(itemId);
  }

  function isAuthorized(itemId, userId) {
    return !!db
      .prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?')
      .get(itemId, userId);
  }

  function effectiveStatus(item) {
    if (item.status === 'maintenance' || item.status === 'retired') return item.status;
    return currentCheckout(item.id) ? 'checked_out' : 'available';
  }

  // ---- Browse (all logged-in users) ----
  router.get('/', requireAuth, (req, res) => {
    const categoryId = req.query.category ? Number(req.query.category) : null;
    const items = db
      .prepare(
        `SELECT i.*, c.name AS category_name
         FROM items i LEFT JOIN categories c ON c.id = i.category_id
         WHERE (? IS NULL OR i.category_id = ?)
         ORDER BY c.name, i.name`
      )
      .all(categoryId, categoryId)
      .map((item) => ({ ...item, effective_status: effectiveStatus(item) }));

    const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();

    res.render('items/list', {
      title: 'Equipment',
      items,
      categories,
      selectedCategory: categoryId,
    });
  });

  // ---- Add item form (admin) — must come before /:id ----
  router.get('/new', requireRole('admin'), (req, res) => {
    const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
    res.render('items/form', { title: 'Add item', item: null, categories, error: null });
  });

  router.post('/', requireRole('admin'), (req, res) => {
    const { name, asset_tag, category_id, description, loan_period_hours, requires_authorization } = req.body;
    if (!name || !name.trim()) {
      const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
      return res.status(400).render('items/form', {
        title: 'Add item',
        item: req.body,
        categories,
        error: 'Name is required.',
      });
    }
    const info = db
      .prepare(
        `INSERT INTO items (name, asset_tag, category_id, description, loan_period_hours, requires_authorization)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        name.trim(),
        asset_tag ? asset_tag.trim() : null,
        category_id || null,
        description || null,
        Number(loan_period_hours) || 72,
        requires_authorization ? 1 : 0
      );
    res.redirect(`/items/${info.lastInsertRowid}`);
  });

  // ---- Detail (all logged-in users) ----
  router.get('/:id', requireAuth, (req, res) => {
    const item = db
      .prepare(
        `SELECT i.*, c.name AS category_name
         FROM items i LEFT JOIN categories c ON c.id = i.category_id
         WHERE i.id = ?`
      )
      .get(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });

    const status = effectiveStatus(item);
    const active = currentCheckout(item.id);
    const reservations = upcomingReservations(item.id);
    const authorized = item.requires_authorization ? isAuthorized(item.id, req.user.id) : true;

    let authorizedUsers = [];
    if (req.user.role === 'admin' && item.requires_authorization) {
      authorizedUsers = db
        .prepare(
          `SELECT u.id, u.name, u.email FROM item_authorizations a
           JOIN users u ON u.id = a.user_id WHERE a.item_id = ? ORDER BY u.name`
        )
        .all(item.id);
    }

    res.render('items/detail', {
      title: item.name,
      item,
      status,
      active,
      reservations,
      authorized,
      authorizedUsers,
    });
  });

  // ---- Edit (admin) ----
  router.get('/:id/edit', requireRole('admin'), (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
    res.render('items/form', { title: 'Edit item', item, categories, error: null });
  });

  router.put('/:id', requireRole('admin'), (req, res) => {
    const { name, asset_tag, category_id, description, loan_period_hours, requires_authorization, status } = req.body;
    db.prepare(
      `UPDATE items SET name = ?, asset_tag = ?, category_id = ?, description = ?,
       loan_period_hours = ?, requires_authorization = ?, status = ? WHERE id = ?`
    ).run(
      name.trim(),
      asset_tag ? asset_tag.trim() : null,
      category_id || null,
      description || null,
      Number(loan_period_hours) || 72,
      requires_authorization ? 1 : 0,
      status || 'available',
      req.params.id
    );
    res.redirect(`/items/${req.params.id}`);
  });

  router.delete('/:id', requireRole('admin'), (req, res) => {
    // Retire rather than hard-delete, so checkout/reservation history is preserved.
    db.prepare("UPDATE items SET status = 'retired' WHERE id = ?").run(req.params.id);
    res.redirect('/items');
  });

  // ---- Per-item authorization management (admin) ----
  router.post('/:id/authorizations', requireRole('admin'), (req, res) => {
    const { email } = req.body;
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get((email || '').trim().toLowerCase());
    if (user) {
      db.prepare(
        'INSERT OR IGNORE INTO item_authorizations (item_id, user_id, granted_by) VALUES (?, ?, ?)'
      ).run(req.params.id, user.id, req.user.id);
    }
    res.redirect(`/items/${req.params.id}`);
  });

  router.delete('/:id/authorizations/:userId', requireRole('admin'), (req, res) => {
    db.prepare('DELETE FROM item_authorizations WHERE item_id = ? AND user_id = ?').run(
      req.params.id,
      req.params.userId
    );
    res.redirect(`/items/${req.params.id}`);
  });

  return router;
};
