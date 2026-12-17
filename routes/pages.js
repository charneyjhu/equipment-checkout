// Admin-editable text pages. Currently just Policies (stored in the `pages` table).
const express = require('express');
const time = require('../lib/time');
const richtext = require('../lib/richtext');
const { requireRole, flash } = require('../middleware/auth');

module.exports = function (db) {
  const router = express.Router();
  const adminOnly = requireRole('admin');
  const policies = () => db.prepare("SELECT * FROM pages WHERE slug = 'policies'").get();

  // Viewable without logging in (linked from the login page); only editing needs an admin.
  router.get('/policies', (req, res) => {
    res.render('pages/policies', { title: 'Policies', page: policies() });
  });

  router.get('/policies/edit', adminOnly, (req, res) => {
    res.render('pages/policies_edit', { title: 'Edit policies', page: policies() });
  });

  router.post('/policies', adminOnly, (req, res) => {
    db.prepare(
      `INSERT INTO pages (slug, body_html, updated_at, updated_by) VALUES ('policies', ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET body_html = excluded.body_html, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).run(richtext.clean(req.body.body_html), time.now(), req.realUser ? req.realUser.id : req.user.id);
    flash(req, 'Policies saved.');
    res.redirect('/policies');
  });

  return router;
};
