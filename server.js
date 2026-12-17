require('dotenv').config();
// All reservation times are local wall-clock times in this zone.
process.env.TZ = process.env.TZ || 'America/New_York';

const path = require('path');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const methodOverride = require('method-override');
const expressLayouts = require('express-ejs-layouts');

const db = require('./db/db');
const time = require('./lib/time');
const { SITE_NAME, SUPPORT_EMAIL } = require('./lib/site');
const { loadUser, requireAuth, isStaff } = require('./middleware/auth');

const deps = {
  hours: require('./lib/hours')(db),
  availability: require('./lib/availability')(db),
};

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('layout', 'layout');
app.use(expressLayouts);

Object.assign(app.locals, {
  SITE_NAME,
  SUPPORT_EMAIL,
  fmt: time.fmt,
  fmtDate: time.fmtDate,
  fmtTime: time.fmtTime,
  toInput: time.toInput,
  SLOTS: time.slots(),
});

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));
// Rich-text editor for item info (admin item form), served locally rather than from a CDN.
app.use('/vendor/trix', express.static(path.join(__dirname, 'node_modules', 'trix', 'dist'), { index: false }));

app.use(
  session({
    store: new SQLiteStore({ db: 'sessions.sqlite3', dir: path.join(__dirname, 'db') }),
    secret: process.env.SESSION_SECRET || 'dev_secret_change_me',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.SECURE_COOKIES === 'true',
      maxAge: 1000 * 60 * 60 * 12, // 12 hours
    },
  })
);

app.use(loadUser(db));

// Flash messages, cart count, role helper for every view.
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  if (req.session.flash) delete req.session.flash;
  res.locals.isStaff = isStaff(req.user);
  // Per-user display preferences.
  const h24 = !!req.user && req.user.time_format === '24';
  res.locals.h24 = h24;
  res.locals.devAdminLogin = process.env.DEV_ADMIN_LOGIN === 'true';
  res.locals.theme = (req.user && req.user.theme) || 'system';
  res.locals.fmt = (s) => time.fmt(s, h24);
  res.locals.fmtTime = (s) => time.fmtTime(s, h24);
  // Today's hours, shown under the site name in the header.
  if (req.user) {
    const now = new Date();
    const s = deps.hours.sessionOn(now);
    res.locals.todayHours = s.closed
      ? { closed: true, note: s.note }
      : { closed: false, open: s.open, close: s.close, note: s.note, openNow: now >= s.openAt && now <= s.closeAt };
  }
  const lines = (req.session.cart && req.session.cart.lines) || {};
  res.locals.cartCount = Object.values(lines).reduce((a, b) => a + Number(b), 0);
  next();
});

// ---- Routes ----
app.use('/', require('./routes/auth')(db));
app.use('/items', require('./routes/items')(db, deps));
app.use('/cart', require('./routes/cart')(db, deps));
app.use('/', require('./routes/reservations')(db, deps));
app.use('/', require('./routes/desk')(db));
app.use('/', require('./routes/hours')(db, deps));
app.use('/', require('./routes/pages')(db));
app.use('/inventory', require('./routes/inventory')(db));
app.use('/admin', require('./routes/admin')(db));

app.get('/', requireAuth, (req, res) => {
  res.redirect(isStaff(req.user) ? '/desk' : '/items');
});

app.use((req, res) => {
  res.status(404).render('error', { title: 'Not found', message: 'Page not found.' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Error', message: 'Something went wrong.' });
});

require('./lib/jobs')(db);

app.listen(PORT, () => {
  console.log(`${SITE_NAME} running at http://localhost:${PORT}`);
});
