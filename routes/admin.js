const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const notify = require('../lib/notify');
const { requireRole, flash } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();
  router.use(requireRole('admin'));

  // ---- Users ----
  const allUsers = () =>
    db.prepare('SELECT id, name, email, role, active, activated_at, created_at FROM users ORDER BY name').all();

  router.get('/users', (req, res) => {
    res.render('admin/users', { title: 'Manage users', users: allUsers(), error: null });
  });

  // New accounts get an emailed activation link to choose their own password.
  router.post('/users', (req, res) => {
    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const role = ['admin', 'worker', 'user'].includes(req.body.role) ? req.body.role : 'user';
    const fail = (error) => res.status(400).render('admin/users', { title: 'Manage users', users: allUsers(), error });
    if (!name || !email) return fail('Name and email are required.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return fail('That email is already in use.');

    // Unusable random password until they activate.
    const placeholder = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);
    const info = db
      .prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(name, email, placeholder, role);
    notify.accountLink(db, { id: info.lastInsertRowid, name, email, activated_at: null });
    flash(req, `Account created. An activation email was sent to ${email}.`);
    res.redirect('/admin/users');
  });

  router.post('/users/:id/send-link', (req, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (user) {
      notify.accountLink(db, user);
      flash(req, `${user.activated_at ? 'Password reset' : 'Activation'} link sent to ${user.email}.`);
    }
    res.redirect('/admin/users');
  });

  router.put('/users/:id/role', (req, res) => {
    const { role } = req.body;
    if (['admin', 'worker', 'user'].includes(role)) {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
    }
    res.redirect('/admin/users');
  });

  router.put('/users/:id/toggle-active', (req, res) => {
    const user = db.prepare('SELECT active FROM users WHERE id = ?').get(req.params.id);
    if (user) db.prepare('UPDATE users SET active = ? WHERE id = ?').run(user.active ? 0 : 1, req.params.id);
    res.redirect('/admin/users');
  });

  // ---- Categories ----
  const allCategories = () =>
    db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM items i WHERE i.category_id = c.id AND i.status != 'retired') AS item_count
         FROM categories c ORDER BY c.sort_order, c.name`
      )
      .all();

  router.get('/categories', (req, res) => {
    res.render('admin/categories', { title: 'Manage categories', categories: allCategories(), error: null });
  });

  router.post('/categories', (req, res) => {
    const name = (req.body.name || '').trim();
    const fail = (error) =>
      res.status(400).render('admin/categories', { title: 'Manage categories', categories: allCategories(), error });
    if (!name) return fail('Name is required.');
    try {
      db.prepare(
        `INSERT INTO categories (name, description, staff_only, sort_order)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories))`
      ).run(
        name,
        (req.body.description || '').trim() || null,
        req.body.staff_only ? 1 : 0
      );
    } catch (e) {
      return fail('That category already exists.');
    }
    res.redirect('/admin/categories');
  });

  // Save a new order: `order` is a comma-separated list of category ids, first to last.
  // Called by the drag-and-drop script (fetch) and answers 204; plain posts get a redirect.
  const saveOrder = db.transaction((ids) => {
    const set = db.prepare('UPDATE categories SET sort_order = ? WHERE id = ?');
    ids.forEach((id, i) => set.run(i, id));
  });
  router.post('/categories/order', (req, res) => {
    const ids = String(req.body.order || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length || new Set(ids).size !== ids.length) return res.status(400).send('Bad order');
    const known = new Set(db.prepare('SELECT id FROM categories').all().map((r) => r.id));
    if (!ids.every((id) => known.has(id))) return res.status(400).send('Unknown category');
    // Anything not mentioned (e.g. added in another tab) keeps its place after the listed ones.
    const rest = allCategories().map((c) => c.id).filter((id) => !ids.includes(id));
    saveOrder([...ids, ...rest]);
    res.status(204).end();
  });

  // No-JavaScript / keyboard fallback: nudge one category up or down.
  router.put('/categories/:id/move', (req, res) => {
    const ids = allCategories().map((c) => c.id);
    const i = ids.indexOf(Number(req.params.id));
    const j = req.query.dir === 'up' ? i - 1 : i + 1;
    if (i !== -1 && j >= 0 && j < ids.length) {
      [ids[i], ids[j]] = [ids[j], ids[i]];
      saveOrder(ids);
    }
    res.redirect('/admin/categories');
  });

  router.put('/categories/:id/staff-only', (req, res) => {
    db.prepare('UPDATE categories SET staff_only = 1 - staff_only WHERE id = ?').run(req.params.id);
    res.redirect('/admin/categories');
  });

  router.delete('/categories/:id', (req, res) => {
    db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
    res.redirect('/admin/categories');
  });

  // ---- Email log ----
  router.get('/emails', (req, res) => {
    const emails = db
      .prepare('SELECT id, to_addr, subject, status, error, created_at FROM email_log ORDER BY id DESC LIMIT 300')
      .all();
    res.render('admin/emails', {
      title: 'Email log',
      emails,
      smtpConfigured: !!process.env.SMTP_HOST,
    });
  });

  router.get('/emails/:id', (req, res) => {
    const email = db.prepare('SELECT * FROM email_log WHERE id = ?').get(req.params.id);
    if (!email) return res.status(404).render('error', { title: 'Not found', message: 'Email not found.' });
    res.render('admin/email', { title: email.subject, email });
  });

  return router;
};
