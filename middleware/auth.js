// Attaches req.user (or null) to every request based on session data.
function loadUser(db) {
  return (req, res, next) => {
    if (req.session && req.session.userId) {
      const user = db
        .prepare('SELECT id, name, email, role, active FROM users WHERE id = ?')
        .get(req.session.userId);
      if (user && user.active) {
        req.user = user;
      } else {
        req.user = null;
        req.session.destroy(() => {});
      }
    } else {
      req.user = null;
    }
    res.locals.currentUser = req.user;
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) {
    req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  next();
}

// Usage: requireRole('admin') or requireRole('admin', 'worker')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      req.session.returnTo = req.originalUrl;
      return res.redirect('/login');
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).render('error', {
        title: 'Access denied',
        message: "You don't have permission to view this page.",
      });
    }
    next();
  };
}

module.exports = { loadUser, requireAuth, requireRole };
