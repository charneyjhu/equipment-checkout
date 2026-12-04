// The cart lives in the session: { lines: { itemId: quantity } }. Placing it
// creates one reservation with a single pickup/return window.
const express = require('express');
const time = require('../lib/time');
const notify = require('../lib/notify');
const units = require('../lib/units');
const { validateTimes } = require('../lib/rules');
const { requireAuth, isStaff, flash } = require('../middleware/auth');
const { ITEM_QUERY } = require('./items');

module.exports = function (db, { availability, hours }) {
  const router = express.Router();
  router.use(requireAuth);

  const getItem = (id) => db.prepare(`${ITEM_QUERY} WHERE i.id = ?`).get(id);
  const canSee = (user, item) =>
    !!item && (isStaff(user) || (!item.staff_only && !['retired', 'lost'].includes(item.status)));

  function cart(req) {
    if (!req.session.cart) req.session.cart = { lines: {} };
    return req.session.cart;
  }

  function cartLines(req) {
    const c = cart(req);
    const lines = [];
    for (const [id, qty] of Object.entries(c.lines)) {
      const item = getItem(id);
      if (!canSee(req.user, item)) {
        delete c.lines[id];
        continue;
      }
      lines.push({ item, quantity: Number(qty) });
    }
    return lines.sort((a, b) => a.item.name.localeCompare(b.item.name));
  }

  function renderCart(req, res, { errors = [], form = {} } = {}, status = 200) {
    const lines = cartLines(req);
    const loanHours = lines.length ? Math.min(...lines.map((l) => l.item.loan_period_hours)) : null;
    res.status(status).render('cart/index', {
      title: 'Cart',
      lines,
      loanHours,
      needsApproval: lines.filter((l) => l.item.needs_approval).map((l) => l.item.name),
      upcomingHours: hours.upcoming(14),
      sessions: hours.sessionMap(),
      errors,
      // Re-fill the pickers after a validation error.
      form: { ...form, pickup: time.fromBody(form, 'pickup_time'), ret: time.fromBody(form, 'return_time') },
    });
  }

  router.get('/', (req, res) => renderCart(req, res));

  router.post('/add', (req, res) => {
    const item = getItem(req.body.item_id);
    const back = req.get('Referer') || '/items';
    if (!canSee(req.user, item)) {
      flash(req, 'Item not found.', 'error');
      return res.redirect(back);
    }
    if (units.isBlocked(item.status) || item.quantity < 1) {
      flash(req, `${item.name} isn't available right now.`, 'error');
      return res.redirect(back);
    }
    const c = cart(req);
    if (item.kind !== 'unique') {
      const add = Math.max(1, parseInt(req.body.quantity, 10) || 1);
      c.lines[item.id] = Math.min(item.quantity, (c.lines[item.id] || 0) + add);
    } else {
      c.lines[item.id] = 1;
    }
    flash(req, `Added ${item.kind !== 'unique' ? `${c.lines[item.id]} × ` : ''}${item.name} to your cart.`);
    res.redirect(back);
  });

  router.post('/update', (req, res) => {
    const c = cart(req);
    // Fields are named qty_<itemId> (bracket names like qty[6] get parsed into arrays).
    const qty = Object.entries(req.body)
      .filter(([k]) => /^qty_\d+$/.test(k))
      .map(([k, v]) => [k.slice(4), v]);
    for (const [id, raw] of qty) {
      const item = getItem(id);
      const n = parseInt(raw, 10);
      if (!item || !n || n <= 0) delete c.lines[id];
      else c.lines[id] = item.kind !== 'unique' ? Math.min(item.quantity, n) : 1;
    }
    res.redirect('/cart');
  });

  router.post('/remove/:id', (req, res) => {
    delete cart(req).lines[req.params.id];
    res.redirect('/cart');
  });

  router.post('/checkout', (req, res) => {
    const lines = cartLines(req);
    if (!lines.length) {
      flash(req, 'Your cart is empty.', 'error');
      return res.redirect('/cart');
    }
    const staff = isStaff(req.user);
    const errors = [];

    // Staff can place a reservation on someone else's behalf (walk-ups, phone requests).
    let borrower = req.user;
    const forEmail = staff ? (req.body.for_email || '').trim().toLowerCase() : '';
    if (forEmail) {
      borrower = db.prepare('SELECT * FROM users WHERE email = ?').get(forEmail);
      if (!borrower || !borrower.active) {
        return renderCart(req, res, { errors: [`No active account found for ${forEmail}.`], form: req.body }, 400);
      }
    }

    for (const { item } of lines) {
      if (item.requires_authorization && borrower.role === 'user') {
        const ok = db
          .prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?')
          .get(item.id, borrower.id);
        if (!ok) {
          errors.push(
            borrower.id === req.user.id
              ? `You're not authorized to borrow ${item.name}. Ask the checkout center for access, or remove it from your cart.`
              : `${borrower.name} is not authorized to borrow ${item.name}.`
          );
        }
      }
    }

    const loanHours = Math.min(...lines.map((l) => l.item.loan_period_hours));
    const t = validateTimes({
      pickupStr: time.fromBody(req.body, 'pickup_time'),
      returnStr: time.fromBody(req.body, 'return_time'),
      loanHours,
      staff,
      hours,
      h24: req.user.time_format === '24',
    });
    errors.push(...t.errors);
    if (!t.errors.length) {
      errors.push(...availability.checkLines(lines, time.toStore(t.pickup), time.toStore(t.ret)));
    }
    if (errors.length) return renderCart(req, res, { errors, form: req.body }, 400);

    // Reservations made by staff are confirmed; otherwise only items flagged
    // "needs approval" send it to the approval queue.
    const status = staff || !lines.some((l) => l.item.needs_approval) ? 'confirmed' : 'pending';
    const now = time.now();
    const id = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO reservations (user_id, pickup_time, return_time, status, notes, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(borrower.id, time.toStore(t.pickup), time.toStore(t.ret), status, (req.body.notes || '').trim() || null, req.user.id, now, now);
      const insertLine = db.prepare('INSERT INTO reservation_lines (reservation_id, item_id, quantity) VALUES (?, ?, ?)');
      for (const l of lines) insertLine.run(info.lastInsertRowid, l.item.id, l.quantity);
      return info.lastInsertRowid;
    })();

    req.session.cart = { lines: {} };
    notify.reservation(db, id, 'created');
    flash(
      req,
      status === 'pending'
        ? `Reservation #${id} submitted. It needs staff approval; you'll get an email when it's reviewed.`
        : `Reservation #${id} confirmed. A confirmation email is on its way.`
    );
    res.redirect(`/reservations/${id}`);
  });

  return router;
};
