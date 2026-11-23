const express = require('express');
const bcrypt = require('bcryptjs');

module.exports = function (db) {
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('login', { title: 'Log in', error: null });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get((email || '').trim().toLowerCase());

    if (!user || !user.active || !bcrypt.compareSync(password || '', user.password_hash)) {
      return res.status(401).render('login', {
        title: 'Log in',
        error: 'Incorrect email or password.',
      });
    }

    req.session.regenerate((err) => {
      if (err) {
        return res.status(500).render('login', { title: 'Log in', error: 'Something went wrong. Try again.' });
      }
      req.session.userId = user.id;
      const dest = req.session.returnTo || '/';
      delete req.session.returnTo;
      res.redirect(dest);
    });
  });

  router.post('/logout', (req, res) => {
    req.session.destroy(() => {
      res.redirect('/login');
    });
  });

  return router;
};
