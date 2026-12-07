// Attaches req.user (or null) to every request based on session data.
function loadUser(db) {
  return (req, res, next) => {
    if (req.session && req.session.userId) {
      const user = db
        .prepare('SELECT id, name, email, role, active, activated_at, time_format, theme FROM users WHERE id = ?')
        .get(req.session.userId);
      if (user && user.active) {
        // "View as patron": staff browse with a regular user's role until they switch back.
        // req.realUser keeps their actual account for the switch-back route.
        req.realUser = user;
        req.user = req.session.viewAsPatron && isStaff(user) ? { ...user, role: 'user' } : user;
      } else {
        req.user = null;
        req.session.destroy(() => {});
      }
    } else {
      req.user = null;
    }
    res.locals.currentUser = req.user;
    res.locals.viewingAsPatron = !!(req.realUser && req.realUser !== req.user);
    res.locals.canViewAsPatron = isStaff(req.realUser) && !res.locals.viewingAsPatron;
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

const isStaff = (user) => !!user && (user.role === 'admin' || user.role === 'worker');

// Stores a one-shot message shown at the top of the next page.
function flash(req, msg, type = 'ok') {
  req.session.flash = { type, msg: Array.isArray(msg) ? msg.join(' ') : msg };
}

module.exports = { loadUser, requireAuth, requireRole, isStaff, flash };
