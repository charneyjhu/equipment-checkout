const express = require('express');
const { requireAuth, requireRole, isStaff } = require('../middleware/auth');

const ITEM_QUERY = `SELECT i.*, c.name AS category_name, COALESCE(c.staff_only, 0) AS staff_only
                    FROM items i LEFT JOIN categories c ON c.id = i.category_id`;

function itemFromBody(b) {
  const kind = b.kind === 'bulk' ? 'bulk' : 'unique';
  return {
    name: (b.name || '').trim(),
    kind,
    quantity: kind === 'bulk' ? Math.max(1, parseInt(b.quantity, 10) || 1) : 1,
    asset_tag: kind === 'unique' && b.asset_tag && b.asset_tag.trim() ? b.asset_tag.trim() : null,
    category_id: b.category_id ? Number(b.category_id) : null,
    description: b.description ? b.description.trim() : null,
    loan_period_hours: Math.max(1, parseInt(b.loan_period_hours, 10) || 48),
    requires_authorization: b.requires_authorization ? 1 : 0,
    needs_approval: b.needs_approval ? 1 : 0,
    status: ['available', 'maintenance', 'retired'].includes(b.status) ? b.status : 'available',
  };
}

module.exports = function (db, { availability }) {
  const router = express.Router();

  const getItem = (id) => db.prepare(`${ITEM_QUERY} WHERE i.id = ?`).get(id);
  const canSee = (user, item) => !!item && (isStaff(user) || (!item.staff_only && item.status !== 'retired'));
  const isAuthorized = (itemId, userId) =>
    !!db.prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?').get(itemId, userId);

  function decorate(item) {
    const out = availability.outNow(item.id);
    const blocked = item.status === 'maintenance' || item.status === 'retired';
    const availableNow = blocked ? 0 : Math.max(0, item.quantity - out);
    const effective = blocked ? item.status : availableNow > 0 ? 'available' : 'checked_out';
    return { ...item, out_now: out, available_now: availableNow, effective_status: effective };
  }

  const categoriesFor = (user) =>
    db.prepare(`SELECT * FROM categories ${isStaff(user) ? '' : 'WHERE staff_only = 0'} ORDER BY name`).all();

  // ---- Browse ----
  router.get('/', requireAuth, (req, res) => {
    const categoryId = req.query.category ? Number(req.query.category) : null;
    const showRetired = req.user.role === 'admin' && req.query.retired === '1';
    const items = db
      .prepare(
        `${ITEM_QUERY}
         WHERE (@cat IS NULL OR i.category_id = @cat)
           AND (@staff = 1 OR COALESCE(c.staff_only, 0) = 0)
           AND (@retired = 1 OR i.status != 'retired')
         ORDER BY c.name, i.name`
      )
      .all({ cat: categoryId, staff: isStaff(req.user) ? 1 : 0, retired: showRetired ? 1 : 0 })
      .map(decorate);

    res.render('items/list', {
      title: 'Equipment',
      items,
      categories: categoriesFor(req.user),
      selectedCategory: categoryId,
      showRetired,
      cartLines: (req.session.cart && req.session.cart.lines) || {},
    });
  });

  // ---- Add item (admin) — before /:id ----
  router.get('/new', requireRole('admin'), (req, res) => {
    res.render('items/form', { title: 'Add item', item: null, categories: categoriesFor(req.user), error: null });
  });

  router.post('/', requireRole('admin'), (req, res) => {
    const it = itemFromBody(req.body);
    const fail = (error) =>
      res.status(400).render('items/form', { title: 'Add item', item: null, draft: it, categories: categoriesFor(req.user), error });
    if (!it.name) return fail('Name is required.');
    try {
      const info = db
        .prepare(
          `INSERT INTO items (name, kind, quantity, asset_tag, category_id, description, loan_period_hours, requires_authorization, needs_approval)
           VALUES (@name, @kind, @quantity, @asset_tag, @category_id, @description, @loan_period_hours, @requires_authorization, @needs_approval)`
        )
        .run(it);
      res.redirect(it.kind === 'bulk' ? '/items' : `/items/${info.lastInsertRowid}`);
    } catch (e) {
      if (String(e.message).includes('asset_tag')) return fail('That asset tag is already used by another item.');
      throw e;
    }
  });

  // ---- Detail ----
  router.get('/:id(\\d+)', requireAuth, (req, res) => {
    const item = getItem(req.params.id);
    if (!canSee(req.user, item)) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    // Bulk items don't have their own page for regular users.
    if (item.kind === 'bulk' && !isStaff(req.user)) {
      return res.redirect(item.category_id ? `/items?category=${item.category_id}` : '/items');
    }

    const bookings = db
      .prepare(
        `SELECT r.id, r.pickup_time, r.return_time, r.status, r.user_id, u.name AS user_name, l.quantity
         FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id JOIN users u ON u.id = r.user_id
         WHERE l.item_id = ? AND l.returned_at IS NULL AND r.status IN ('pending', 'confirmed', 'checked_out')
         ORDER BY r.pickup_time`
      )
      .all(item.id);

    const authorized = !item.requires_authorization || isStaff(req.user) || isAuthorized(item.id, req.user.id);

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
      item: decorate(item),
      bookings,
      authorized,
      authorizedUsers,
      inCart: !!(req.session.cart && req.session.cart.lines[item.id]),
    });
  });

  // ---- Edit (admin) ----
  router.get('/:id(\\d+)/edit', requireRole('admin'), (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    res.render('items/form', { title: 'Edit item', item, categories: categoriesFor(req.user), error: null });
  });

  router.put('/:id(\\d+)', requireRole('admin'), (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    const it = itemFromBody(req.body);
    const fail = (error) =>
      res.status(400).render('items/form', { title: 'Edit item', item, draft: it, categories: categoriesFor(req.user), error });
    if (!it.name) return fail('Name is required.');
    try {
      db.prepare(
        `UPDATE items SET name = @name, kind = @kind, quantity = @quantity, asset_tag = @asset_tag, category_id = @category_id,
           description = @description, loan_period_hours = @loan_period_hours,
           requires_authorization = @requires_authorization, needs_approval = @needs_approval, status = @status
         WHERE id = @id`
      ).run({ ...it, id: item.id });
    } catch (e) {
      if (String(e.message).includes('asset_tag')) return fail('That asset tag is already used by another item.');
      throw e;
    }
    res.redirect(`/items/${item.id}`);
  });

  router.delete('/:id(\\d+)', requireRole('admin'), (req, res) => {
    // Retire rather than hard-delete, so reservation history is preserved.
    db.prepare("UPDATE items SET status = 'retired' WHERE id = ?").run(req.params.id);
    res.redirect('/items');
  });

  // ---- Per-item authorization management (admin) ----
  router.post('/:id(\\d+)/authorizations', requireRole('admin'), (req, res) => {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get((req.body.email || '').trim().toLowerCase());
    if (user) {
      db.prepare('INSERT OR IGNORE INTO item_authorizations (item_id, user_id, granted_by) VALUES (?, ?, ?)').run(
        req.params.id,
        user.id,
        req.user.id
      );
    }
    res.redirect(`/items/${req.params.id}`);
  });

  router.delete('/:id(\\d+)/authorizations/:userId', requireRole('admin'), (req, res) => {
    db.prepare('DELETE FROM item_authorizations WHERE item_id = ? AND user_id = ?').run(req.params.id, req.params.userId);
    res.redirect(`/items/${req.params.id}`);
  });

  return router;
};

module.exports.ITEM_QUERY = ITEM_QUERY;
