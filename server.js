require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const methodOverride = require('method-override');
const expressLayouts = require('express-ejs-layouts');

const db = require('./db/db');
const { loadUser, requireAuth } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('layout', 'layout');
app.use(expressLayouts);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));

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

// ---- Routes ----
app.use('/', require('./routes/auth')(db));
app.use('/items', require('./routes/items')(db));
app.use('/', require('./routes/reservations')(db));
app.use('/', require('./routes/checkouts')(db));
app.use('/admin', require('./routes/admin')(db));

app.get('/', requireAuth, (req, res) => {
  res.redirect('/items');
});

app.use((req, res) => {
  res.status(404).render('error', { title: 'Not found', message: 'Page not found.' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Error', message: 'Something went wrong.' });
});

app.listen(PORT, () => {
  console.log(`Equipment checkout system running at http://localhost:${PORT}`);
});
