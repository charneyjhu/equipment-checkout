const express = require('express');
const bcrypt = require('bcryptjs');
const { requireRole } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();
  router.use(requireRole('admin'));

  // ---- Users ----
  router.get('/users', (req, res) => {
    const users = db.prepare('SELECT id, name, email, role, active, created_at FROM users ORDER BY name').all();
    res.render('admin/users', { title: 'Manage users', users, error: null });
  });

  router.post('/users', (req, res) => {
    const { name, email, password, role } = req.body;
    if (!name || !email || !password) {
      const users = db.prepare('SELECT id, name, email, role, active, created_at FROM users ORDER BY name').all();
      return res.status(400).render('admin/users', { title: 'Manage users', users, error: 'Name, email, and password are all required.' });
    }
    try {
      const hash = bcrypt.hashSync(password, 12);
      db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
        name.trim(),
        email.trim().toLowerCase(),
        hash,
        ['admin', 'worker', 'user'].includes(role) ? role : 'user'
      );
      res.redirect('/admin/users');
    } catch (e) {
      const users = db.prepare('SELECT id, name, email, role, active, created_at FROM users ORDER BY name').all();
      res.status(400).render('admin/users', { title: 'Manage users', users, error: 'That email is already in use.' });
    }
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
    if (user) {
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(user.active ? 0 : 1, req.params.id);
    }
    res.redirect('/admin/users');
  });

  // ---- Categories ----
  router.get('/categories', (req, res) => {
    const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
    res.render('admin/categories', { title: 'Manage categories', categories, error: null });
  });

  router.post('/categories', (req, res) => {
    const { name, description } = req.body;
    if (!name || !name.trim()) {
      const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
      return res.status(400).render('admin/categories', { title: 'Manage categories', categories, error: 'Name is required.' });
    }
    try {
      db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run(name.trim(), description || null);
      res.redirect('/admin/categories');
    } catch (e) {
      const categories = db.prepare('SELECT * FROM categories ORDER BY name').all();
      res.status(400).render('admin/categories', { title: 'Manage categories', categories, error: 'That category already exists.' });
    }
  });

  router.delete('/categories/:id', (req, res) => {
    db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
    res.redirect('/admin/categories');
  });

  return router;
};
