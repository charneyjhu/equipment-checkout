const express = require('express');
const time = require('../lib/time');
const notify = require('../lib/notify');
const { load, list } = require('../lib/reservations');
const units = require('../lib/units');
const { validateTimes } = require('../lib/rules');
const { requireAuth, requireRole, isStaff, flash } = require('../middleware/auth');

const STATUS_FILTERS = {
  active: ['pending', 'confirmed', 'checked_out'],
  pending: ['pending'],
  confirmed: ['confirmed'],
  checked_out: ['checked_out'],
  returned: ['returned'],
  cancelled: ['cancelled', 'denied'],
  all: ['pending', 'confirmed', 'checked_out', 'returned', 'cancelled', 'denied'],
};

module.exports = function (db, { availability, hours }) {
  const router = express.Router();
  const staffOnly = requireRole('admin', 'worker');

  const notFound = (res) => res.status(404).render('error', { title: 'Not found', message: 'Reservation not found.' });
  const back = (req, r) => `/reservations/${r.id}`;

  // Loads :id and checks the viewer may see it. Returns null after responding on failure.
  function loadFor(req, res) {
    const r = load(db, req.params.id);
    if (!r || (r.user_id !== req.user.id && !isStaff(req.user))) {
      notFound(res);
      return null;
    }
    return r;
  }

  const touch = (id) => db.prepare('UPDATE reservations SET updated_at = ? WHERE id = ?').run(time.now(), id);

  // ---- Lists ----
  router.get('/my/reservations', requireAuth, (req, res) => {
    const rows = list(db, 'r.user_id = @uid', { uid: req.user.id });
    res.render('reservations/mine', { title: 'My reservations', rows });
  });

  router.get('/reservations/queue', staffOnly, (req, res) => res.redirect('/reservations?status=pending'));

  router.get('/reservations', staffOnly, (req, res) => {
    const filter = STATUS_FILTERS[req.query.status] ? req.query.status : 'active';
    const statuses = STATUS_FILTERS[filter];
    const q = (req.query.q || '').trim();
    const params = { q: `%${q.toLowerCase()}%`, qid: Number(q.replace('#', '')) || -1 };
    statuses.forEach((s, i) => (params[`s${i}`] = s));
    let where = `r.status IN (${statuses.map((_, i) => `@s${i}`).join(', ')})`;
    if (q) where += ' AND (r.id = @qid OR LOWER(u.name) LIKE @q OR LOWER(u.email) LIKE @q)';
    const rows = list(db, where, params);
    res.render('reservations/list', { title: 'Reservations', rows, filter, q });
  });

  // ---- Detail ----
  router.get('/reservations/:id(\\d+)', requireAuth, (req, res) => {
    const r = loadFor(req, res);
    if (!r) return;
    const staff = isStaff(req.user);
    const names = db.prepare('SELECT id, name FROM users WHERE id IN (?, ?, ?)').all(r.created_by, r.decided_by, r.checked_out_by);
    const nameOf = (id) => (names.find((n) => n.id === id) || {}).name;
    const loanHours = Math.min(...r.lines.map((l) => l.loan_period_hours));
    res.render('reservations/detail', {
      title: `Reservation #${r.id}`,
      r,
      nameOf,
      canEdit: staff ? ['pending', 'confirmed', 'checked_out'].includes(r.status) : ['pending', 'confirmed'].includes(r.status),
      canCancel: ['pending', 'confirmed'].includes(r.status),
      isLate: r.status === 'checked_out' && r.return_time < time.now(),
      latest: time.toStore(hours.latestReturn(time.parse(r.pickup_time), loanHours)),
      loanHours,
      upcomingHours: hours.upcoming(14),
      sessions: hours.sessionMap(),
      // Units that can be handed out, per numbered-unit line (only needed at checkout).
      freeUnits: r.status === 'confirmed' && staff
        ? Object.fromEntries(r.lines.filter((l) => l.kind === 'units').map((l) => [l.id, units.free(db, l.item_id)]))
        : {},
    });
  });

  // ---- Change pickup/return time ----
  router.post('/reservations/:id(\\d+)/edit', requireAuth, (req, res) => {
    const r = loadFor(req, res);
    if (!r) return;
    const staff = isStaff(req.user);
    const editable = staff ? ['pending', 'confirmed', 'checked_out'] : ['pending', 'confirmed'];
    if (!editable.includes(r.status)) {
      flash(req, "This reservation can't be changed any more.", 'error');
      return res.redirect(back(req, r));
    }

    const loanHours = Math.min(...r.lines.map((l) => l.loan_period_hours));
    // Once items are out, only the return time can move.
    const pickupStr = r.status === 'checked_out' ? r.pickup_time : time.fromBody(req.body, 'pickup_time');
    const t = validateTimes({
      pickupStr,
      returnStr: time.fromBody(req.body, 'return_time'),
      loanHours,
      staff,
      hours,
      h24: req.user.time_format === '24',
    });
    const errors = [...t.errors];
    if (!errors.length) {
      const open = r.lines
        .filter((l) => !l.returned_at)
        .map((l) => ({ item: { id: l.item_id, name: l.item_name, quantity: l.item_quantity, status: l.item_status }, quantity: l.quantity }));
      errors.push(...availability.checkLines(open, time.toStore(t.pickup), time.toStore(t.ret), r.id));
    }
    if (errors.length) {
      flash(req, errors, 'error');
      return res.redirect(back(req, r));
    }

    const newPickup = time.toStore(t.pickup);
    const newReturn = time.toStore(t.ret);
    const changes = [];
    const bf = (x) => time.fmt(x, r.user_time_format === '24');
    if (newPickup !== r.pickup_time) changes.push(`Pickup: ${bf(r.pickup_time)} → ${bf(newPickup)}`);
    if (newReturn !== r.return_time) changes.push(`Return: ${bf(r.return_time)} → ${bf(newReturn)}`);
    if (!changes.length) {
      flash(req, 'No changes to save.');
      return res.redirect(back(req, r));
    }

    // A borrower changing a reservation with approval-required items sends it back for review.
    let status = r.status;
    if (!staff && status === 'confirmed' && r.lines.some((l) => l.needs_approval)) status = 'pending';

    db.prepare(
      `UPDATE reservations SET pickup_time = ?, return_time = ?, status = ?, updated_at = ?,
         late_notified_at = CASE WHEN ? > ? THEN NULL ELSE late_notified_at END
       WHERE id = ?`
    ).run(newPickup, newReturn, status, time.now(), newReturn, time.now(), r.id);

    notify.reservation(db, r.id, 'updated', { changes });
    flash(req, status === 'pending' && r.status !== 'pending' ? 'Reservation updated. It now needs staff approval again.' : 'Reservation updated.');
    res.redirect(back(req, r));
  });

  // ---- Cancel (borrower or staff) ----
  router.post('/reservations/:id(\\d+)/cancel', requireAuth, (req, res) => {
    const r = loadFor(req, res);
    if (!r) return;
    if (!['pending', 'confirmed'].includes(r.status)) {
      flash(req, "This reservation can't be cancelled.", 'error');
      return res.redirect(back(req, r));
    }
    db.prepare("UPDATE reservations SET status = 'cancelled', updated_at = ? WHERE id = ?").run(time.now(), r.id);
    notify.reservation(db, r.id, 'cancelled');
    flash(req, `Reservation #${r.id} cancelled.`);
    res.redirect(back(req, r));
  });

  // ---- Approve / deny (staff) ----
  for (const [action, status] of [['approve', 'confirmed'], ['deny', 'denied']]) {
    router.post(`/reservations/:id(\\d+)/${action}`, staffOnly, (req, res) => {
      const r = loadFor(req, res);
      if (!r) return;
      if (r.status !== 'pending') {
        flash(req, 'This reservation is not pending.', 'error');
        return res.redirect(back(req, r));
      }
      db.prepare('UPDATE reservations SET status = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?').run(
        status,
        req.user.id,
        time.now(),
        time.now(),
        r.id
      );
      notify.reservation(db, r.id, action === 'approve' ? 'approved' : 'denied');
      flash(req, `Reservation #${r.id} ${action === 'approve' ? 'approved' : 'denied'}.`);
      res.redirect(req.body.return_to === 'desk' ? '/desk' : back(req, r));
    });
  }

  // ---- Check out (staff hands items over) ----
  router.post('/reservations/:id(\\d+)/checkout', staffOnly, (req, res) => {
    const r = loadFor(req, res);
    if (!r) return;
    if (r.status !== 'confirmed') {
      flash(req, r.status === 'pending' ? 'Approve this reservation before checking it out.' : 'This reservation is not ready for checkout.', 'error');
      return res.redirect(back(req, r));
    }
    const errors = [];
    // For numbered-unit items, staff pick which specific units go out.
    const assignments = [];
    for (const l of r.lines.filter((x) => x.kind === 'units')) {
      const chosen = [...new Set([].concat(req.body[`units_${l.id}`] || []).map(Number).filter(Boolean))];
      const freeIds = new Set(units.free(db, l.item_id).map((u) => u.id));
      if (chosen.length !== l.quantity) {
        errors.push(`Choose exactly ${l.quantity} unit${l.quantity > 1 ? 's' : ''} of ${l.item_name}.`);
      } else if (chosen.some((id) => !freeIds.has(id))) {
        errors.push(`One of the selected ${l.item_name} units isn't available. Pick again.`);
      } else {
        chosen.forEach((unitId) => assignments.push([l.id, unitId]));
      }
    }
    for (const l of r.lines) {
      if (['maintenance', 'retired'].includes(l.item_status)) errors.push(`${l.item_name} is marked ${l.item_status}.`);
      const onShelf = l.item_quantity - availability.outNow(l.item_id, r.id);
      if (l.quantity > onShelf) {
        errors.push(
          onShelf <= 0
            ? `${l.item_name} is still checked out to someone else.`
            : `Only ${onShelf} × ${l.item_name} on the shelf right now.`
        );
      }
    }
    if (errors.length) {
      flash(req, errors, 'error');
      return res.redirect(back(req, r));
    }
    const note = (req.body.condition_out || '').trim();
    const assign = db.prepare('INSERT INTO reservation_line_units (line_id, unit_id) VALUES (?, ?)');
    db.transaction(() => assignments.forEach((a) => assign.run(...a)))();
    db.prepare(
      `UPDATE reservations SET status = 'checked_out', picked_up_at = ?, checked_out_by = ?, updated_at = ?,
         staff_notes = CASE WHEN ? = '' THEN staff_notes ELSE TRIM(COALESCE(staff_notes || char(10), '') || 'Out: ' || ?) END
       WHERE id = ?`
    ).run(time.now(), req.user.id, time.now(), note, note, r.id);
    flash(req, `Reservation #${r.id} checked out to ${r.user_name}. Due ${time.fmt(r.return_time, req.user.time_format === '24')}.`);
    res.redirect(back(req, r));
  });

  // ---- Return some or all items (staff) ----
  router.post('/reservations/:id(\\d+)/return', staffOnly, (req, res) => {
    const r = loadFor(req, res);
    if (!r) return;
    if (r.status !== 'checked_out') {
      flash(req, 'This reservation is not checked out.', 'error');
      return res.redirect(back(req, r));
    }
    const open = r.lines.filter((l) => !l.returned_at);
    const requested = [].concat(req.body.line_ids || []).map(Number);
    const ids = req.body.all ? open.map((l) => l.id) : open.filter((l) => requested.includes(l.id)).map((l) => l.id);
    if (!ids.length) {
      flash(req, 'Select at least one item to check in.', 'error');
      return res.redirect(back(req, r));
    }
    const now = time.now();
    const condition = (req.body.condition_in || '').trim() || null;
    db.transaction(() => {
      const upd = db.prepare(
        'UPDATE reservation_lines SET returned_at = ?, returned_to = ?, condition_in = ? WHERE id = ? AND reservation_id = ?'
      );
      for (const id of ids) upd.run(now, req.user.id, condition, id, r.id);
      const remaining = db
        .prepare('SELECT COUNT(*) AS n FROM reservation_lines WHERE reservation_id = ? AND returned_at IS NULL')
        .get(r.id).n;
      if (remaining === 0) {
        db.prepare("UPDATE reservations SET status = 'returned', completed_at = ?, updated_at = ? WHERE id = ?").run(now, now, r.id);
      } else {
        touch(r.id);
      }
    })();
    notify.reservation(db, r.id, 'returned', { lineIds: ids });
    flash(req, ids.length === open.length ? `All items on #${r.id} checked in.` : `${ids.length} item(s) checked in.`);
    res.redirect(req.body.return_to === 'desk' ? '/desk' : back(req, r));
  });

  return router;
};
