const express = require('express');
const bcrypt = require('bcryptjs');
const tokens = require('../lib/tokens');
const time = require('../lib/time');
const { requireAuth, isStaff, flash } = require('../middleware/auth');

const MIN_PASSWORD = 8;

function passwordProblem(pw, confirm) {
  if (!pw || pw.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (pw !== confirm) return "The two passwords don't match.";
  return null;
}

module.exports = function (db) {
  const router = express.Router();

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('login', { title: 'Log in', error: null });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body;

    // Testing shortcut: with DEV_ADMIN_LOGIN=true, "admin" + blank password logs in as the first admin.
    if (process.env.DEV_ADMIN_LOGIN === 'true' && (email || '').trim().toLowerCase() === 'admin' && !password) {
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1").get();
      if (admin) {
        return req.session.regenerate((err) => {
          if (err) return res.status(500).render('login', { title: 'Log in', error: 'Something went wrong. Try again.' });
          req.session.userId = admin.id;
          res.redirect('/');
        });
      }
    }

    // "Username" is either the full email address or just the part before the @
    // (e.g. jcharne2 for jcharne2@jh.edu). The short form must match exactly one account.
    const login = (email || '').trim().toLowerCase();
    let user;
    if (login.includes('@')) {
      user = db.prepare('SELECT * FROM users WHERE email = ?').get(login);
    } else if (login) {
      const matches = db
        .prepare("SELECT * FROM users WHERE lower(substr(email, 1, instr(email, '@') - 1)) = ?")
        .all(login);
      user = matches.length === 1 ? matches[0] : undefined;
    }

    if (!user || !user.active || !bcrypt.compareSync(password || '', user.password_hash)) {
      return res.status(401).render('login', { title: 'Log in', error: 'Incorrect username or password.' });
    }
    if (!user.activated_at) {
      return res.status(401).render('login', {
        title: 'Log in',
        error: "Your account hasn't been activated yet. Use the link in your activation email to set a password.",
      });
    }

    req.session.regenerate((err) => {
      if (err) return res.status(500).render('login', { title: 'Log in', error: 'Something went wrong. Try again.' });
      req.session.userId = user.id;
      const dest = req.session.returnTo || '/';
      delete req.session.returnTo;
      res.redirect(dest);
    });
  });

  // ---- View as patron (staff only) ----
  // Each view keeps its own cart, so staff-only items don't leak into the patron view.
  router.post('/view-as-patron', requireAuth, (req, res) => {
    if (!isStaff(req.realUser)) return res.redirect('/');
    if (!req.session.viewAsPatron) {
      req.session.staffCart = req.session.cart || null;
      req.session.cart = req.session.patronCart || null;
      req.session.viewAsPatron = true;
    }
    flash(req, "You're now seeing the site the way patrons do.");
    res.redirect('/items');
  });

  router.post('/view-as-patron/exit', requireAuth, (req, res) => {
    if (req.session.viewAsPatron) {
      req.session.patronCart = req.session.cart || null;
      req.session.cart = req.session.staffCart || null;
      delete req.session.staffCart;
      delete req.session.viewAsPatron;
    }
    res.redirect(req.get('Referer') || '/');
  });

  router.post('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
  });

  // ---- Activation / password reset links ----
  router.get('/activate/:token', (req, res) => {
    const t = tokens.find(db, req.params.token);
    if (!t || !t.user_active) {
      return res.status(400).render('error', {
        title: 'Link expired',
        message: 'This link is invalid or has expired. Ask the checkout center to send you a new one.',
      });
    }
    res.render('account/activate', { title: 'Set your password', t, token: req.params.token, error: null });
  });

  router.post('/activate/:token', (req, res) => {
    const t = tokens.find(db, req.params.token);
    if (!t || !t.user_active) {
      return res.status(400).render('error', {
        title: 'Link expired',
        message: 'This link is invalid or has expired. Ask the checkout center to send you a new one.',
      });
    }
    const problem = passwordProblem(req.body.password, req.body.confirm);
    if (problem) {
      return res.status(400).render('account/activate', { title: 'Set your password', t, token: req.params.token, error: problem });
    }
    db.prepare('UPDATE users SET password_hash = ?, activated_at = COALESCE(activated_at, ?) WHERE id = ?').run(
      bcrypt.hashSync(req.body.password, 12),
      time.now(),
      t.user_id
    );
    tokens.consume(db, t.id);
    req.session.regenerate(() => {
      req.session.userId = t.user_id;
      flash(req, 'Your password is set. Welcome!');
      res.redirect('/');
    });
  });

  // ---- Account settings: display preferences + change password ----
  router.get('/account', requireAuth, (req, res) => {
    res.render('account/settings', { title: 'Settings', error: null });
  });

  router.get('/account/password', requireAuth, (req, res) => res.redirect('/account'));

  router.post('/account/preferences', requireAuth, (req, res) => {
    const timeFormat = req.body.time_format === '24' ? '24' : '12';
    const theme = ['system', 'light', 'dark'].includes(req.body.theme) ? req.body.theme : 'system';
    db.prepare('UPDATE users SET time_format = ?, theme = ? WHERE id = ?').run(timeFormat, theme, req.user.id);
    flash(req, 'Preferences saved.');
    res.redirect('/account');
  });

  router.post('/account/password', requireAuth, (req, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const render = (error) => res.status(400).render('account/settings', { title: 'Settings', error });
    if (!bcrypt.compareSync(req.body.current || '', user.password_hash)) return render('Your current password is incorrect.');
    const problem = passwordProblem(req.body.password, req.body.confirm);
    if (problem) return render(problem);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 12), user.id);
    flash(req, 'Password changed.');
    res.redirect('/');
  });

  return router;
};
