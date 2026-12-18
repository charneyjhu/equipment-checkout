const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const units = require('../lib/units');
const richtext = require('../lib/richtext');
const { requireAuth, requireRole, isStaff, flash } = require('../middleware/auth');

const ITEM_QUERY = `SELECT i.*, c.name AS category_name, COALESCE(c.staff_only, 0) AS staff_only
                    FROM items i LEFT JOIN categories c ON c.id = i.category_id`;

const KINDS = ['unique', 'units', 'bulk'];

function itemFromBody(b) {
  const kind = KINDS.includes(b.kind) ? b.kind : 'unique';
  return {
    name: (b.name || '').trim(),
    kind,
    // 'units' quantity is derived from its units (see lib/units.syncQuantity).
    quantity: kind === 'bulk' ? Math.max(1, parseInt(b.quantity, 10) || 1) : 1,
    model: (b.model || '').trim() || null,
    // Units have their own serial numbers; counted items have none.
    serial_number: kind === 'unique' ? (b.serial_number || '').trim() || null : null,
    checkout_notes: units.noteLines(b.checkout_notes).join('\n') || null,
    category_id: b.category_id ? Number(b.category_id) : null,
    location: (b.location || '').trim() || null,
    description: b.description ? b.description.trim() : null,
    staff_notes: b.staff_notes ? b.staff_notes.trim() : null,
    info_html: richtext.clean(b.info_html),
    manual_url: richtext.cleanUrl(b.manual_url), // undefined = invalid
    loan_period_hours: Math.max(1, parseInt(b.loan_period_hours, 10) || 48),
    requires_authorization: b.requires_authorization ? 1 : 0,
    needs_approval: b.needs_approval ? 1 : 0,
    status: units.STATUSES.includes(b.status) ? b.status : 'available',
  };
}

// ---- Item photo uploads (one image per item) ----
// Uploads are resized to fit within MAX_W x MAX_H and re-encoded to stay under MAX_BYTES.
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads', 'items');
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_W = 1920;
const MAX_H = 1080;
const MAX_BYTES = 3 * 1024 * 1024;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, IMAGE_TYPES.includes(file.mimetype)),
});

// Returns { data, ext }. Photos become JPEG; images with transparency become WebP.
async function shrinkImage(buffer) {
  const base = sharp(buffer).rotate().resize(MAX_W, MAX_H, { fit: 'inside', withoutEnlargement: true });
  const { hasAlpha } = await sharp(buffer).metadata();
  let out;
  for (const quality of [85, 75, 65, 55, 45]) {
    out = hasAlpha
      ? { data: await base.clone().webp({ quality }).toBuffer(), ext: 'webp' }
      : { data: await base.clone().jpeg({ quality, mozjpeg: true }).toBuffer(), ext: 'jpg' };
    if (out.data.length <= MAX_BYTES) break;
  }
  return out;
}

function removeUpload(imageUrl) {
  if (!imageUrl || !imageUrl.startsWith('/uploads/items/')) return;
  const file = path.join(UPLOAD_DIR, path.basename(imageUrl));
  fs.rm(file, { force: true }, () => {});
}

module.exports = function (db, { availability }) {
  const router = express.Router();
  const adminOnly = requireRole('admin');

  const getItem = (id) => db.prepare(`${ITEM_QUERY} WHERE i.id = ?`).get(id);
  const canSee = (user, item) =>
    !!item && (isStaff(user) || (!item.staff_only && !['retired', 'lost'].includes(item.status)));
  const isAuthorized = (itemId, userId) =>
    !!db.prepare('SELECT 1 FROM item_authorizations WHERE item_id = ? AND user_id = ?').get(itemId, userId);
  const components = (itemId) =>
    db.prepare('SELECT * FROM item_components WHERE item_id = ? ORDER BY sort_order, id').all(itemId);

  function decorate(item) {
    const out = availability.outNow(item.id);
    const blocked = units.isBlocked(item.status);
    const availableNow = blocked ? 0 : Math.max(0, item.quantity - out);
    const effective = blocked ? item.status : availableNow > 0 ? 'available' : 'checked_out';
    // Borrowers see "X of N available" where N = units in service (item.quantity).
    return { ...item, out_now: out, available_now: availableNow, total: item.quantity, effective_status: effective };
  }

  const categoriesFor = (user) =>
    db.prepare(`SELECT * FROM categories ${isStaff(user) ? '' : 'WHERE staff_only = 0'} ORDER BY sort_order, name`).all();

  const backToItem = (id, anchor = '') => `/items/${id}${anchor}`;

  // Existing locations, offered as suggestions on the item form.
  router.use((req, res, next) => {
    res.locals.locations = () =>
      db.prepare('SELECT DISTINCT location FROM items WHERE location IS NOT NULL ORDER BY location').all().map((r) => r.location);
    next();
  });

  // ---- Browse ----
  router.get('/', requireAuth, (req, res) => {
    const categoryId = req.query.category ? Number(req.query.category) : null;
    const showRetired = req.user.role === 'admin' && req.query.retired === '1';
    const items = db
      .prepare(
        `${ITEM_QUERY}
         WHERE (@cat IS NULL OR i.category_id = @cat)
           AND (@staff = 1 OR COALESCE(c.staff_only, 0) = 0)
           AND (@retired = 1 OR i.status != 'retired')
           AND (@staff = 1 OR i.status != 'lost')
         ORDER BY c.name, i.name`
      )
      .all({ cat: categoryId, staff: isStaff(req.user) ? 1 : 0, retired: showRetired ? 1 : 0 })
      .map(decorate);

    res.render('items/list', {
      title: 'Equipment',
      items,
      categories: categoriesFor(req.user),
      selectedCategory: categoryId,
      showRetired,
      cartLines: (req.session.cart && req.session.cart.lines) || {},
    });
  });

  // ---- Add item (admin) — before /:id ----
  router.get('/new', adminOnly, (req, res) => {
    res.render('items/form', { title: 'Add item', item: null, categories: categoriesFor(req.user), error: null });
  });

  router.post('/', adminOnly, (req, res) => {
    const it = itemFromBody(req.body);
    const fail = (error) =>
      res.status(400).render('items/form', { title: 'Add item', item: null, draft: it, categories: categoriesFor(req.user), error });
    if (!it.name) return fail('Name is required.');
    if (it.manual_url === undefined) return fail('The manual link must be a full web address starting with https://');
    const id = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO items (name, kind, quantity, model, serial_number, checkout_notes, category_id, location,
                              description, staff_notes, info_html, manual_url, loan_period_hours,
                              requires_authorization, needs_approval)
           VALUES (@name, @kind, @quantity, @model, @serial_number, @checkout_notes, @category_id, @location,
                   @description, @staff_notes, @info_html, @manual_url, @loan_period_hours,
                   @requires_authorization, @needs_approval)`
        )
        .run(it);
      const newId = info.lastInsertRowid;
      if (it.kind === 'units') {
        const count = Math.min(200, Math.max(1, parseInt(req.body.unit_count, 10) || 1));
        const ins = db.prepare('INSERT INTO item_units (item_id, label) VALUES (?, ?)');
        for (let n = 1; n <= count; n++) ins.run(newId, `#${n}`);
        units.syncQuantity(db, newId);
      }
      return newId;
    })();
    res.redirect(`/items/${id}`);
  });

  // ---- Detail ----
  router.get('/:id(\\d+)', requireAuth, (req, res) => {
    const item = getItem(req.params.id);
    if (!canSee(req.user, item)) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    // Counted (bulk) items don't have their own page for regular users.
    if (item.kind === 'bulk' && !isStaff(req.user)) {
      return res.redirect(item.category_id ? `/items?category=${item.category_id}` : '/items');
    }

    const bookings = db
      .prepare(
        `SELECT r.id, r.pickup_time, r.return_time, r.status, r.user_id, u.name AS user_name, l.quantity
         FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id JOIN users u ON u.id = r.user_id
         WHERE l.item_id = ? AND l.returned_at IS NULL AND r.status IN ('pending', 'confirmed', 'checked_out')
         ORDER BY r.pickup_time`
      )
      .all(item.id);

    const authorized = !item.requires_authorization || isStaff(req.user) || isAuthorized(item.id, req.user.id);

    let authorizedUsers = [];
    if (req.user.role === 'admin' && item.requires_authorization) {
      authorizedUsers = db
        .prepare(
          `SELECT u.id, u.name, u.email FROM item_authorizations a
           JOIN users u ON u.id = a.user_id WHERE a.item_id = ? ORDER BY u.name`
        )
        .all(item.id);
    }

    res.render('items/detail', {
      title: item.name,
      item: decorate(item),
      bookings,
      authorized,
      authorizedUsers,
      components: components(item.id),
      checkoutNotes: units.noteLines(item.checkout_notes),
      unitList: isStaff(req.user) && item.kind === 'units' ? units.forItem(db, item.id, { includeRetired: req.query.retired === '1' }) : [],
      nextUnitLabel: item.kind === 'units' ? units.nextLabel(db, item.id) : null,
      inCart: !!(req.session.cart && req.session.cart.lines[item.id]),
    });
  });

  // ---- Edit (admin) ----
  router.get('/:id(\\d+)/edit', adminOnly, (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    res.render('items/form', { title: 'Edit item', item, categories: categoriesFor(req.user), error: null });
  });

  router.put('/:id(\\d+)', adminOnly, (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    const it = itemFromBody(req.body);
    const fail = (error) =>
      res.status(400).render('items/form', { title: 'Edit item', item, draft: it, categories: categoriesFor(req.user), error });
    if (!it.name) return fail('Name is required.');
    if (it.manual_url === undefined) return fail('The manual link must be a full web address starting with https://');
    try {
      db.transaction(() => {
        db.prepare(
          `UPDATE items SET name = @name, kind = @kind, quantity = @quantity, model = @model,
             serial_number = @serial_number, checkout_notes = @checkout_notes,
             category_id = @category_id, location = @location, description = @description, staff_notes = @staff_notes,
             info_html = @info_html, manual_url = @manual_url,
             loan_period_hours = @loan_period_hours, requires_authorization = @requires_authorization,
             needs_approval = @needs_approval, status = @status,
             status_note = CASE WHEN @status = 'available' THEN NULL ELSE status_note END
           WHERE id = @id`
        ).run({ ...it, id: item.id });
        // Switching an item to 'units': its existing asset (tag and serial) becomes unit #1.
        if (it.kind === 'units') {
          if (!db.prepare('SELECT 1 FROM item_units WHERE item_id = ?').get(item.id)) {
            db.prepare('INSERT INTO item_units (item_id, label, asset_tag, serial_number) VALUES (?, ?, ?, ?)').run(
              item.id, '#1', item.asset_tag, item.serial_number
            );
            db.prepare('UPDATE items SET asset_tag = NULL WHERE id = ?').run(item.id);
          }
          units.syncQuantity(db, item.id);
        }
      })();
    } catch (e) {
      if (String(e.message).includes('asset_tag')) return fail('That asset tag is already used by another item.');
      throw e;
    }
    res.redirect(`/items/${item.id}`);
  });

  // Change an item's status (in service / maintenance / lost / retired). Items are never
  // hard-deleted, so reservation history is preserved.
  const STATUS_LABELS = { available: 'in service', maintenance: 'in maintenance', lost: 'lost', retired: 'retired' };
  // Single-copy items only: items with several copies track status per unit, further down the page.
  router.put('/:id(\\d+)/status', adminOnly, (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    if (item.kind !== 'unique') {
      flash(req, 'Set the status of each unit in the list below.', 'error');
      return res.redirect(backToItem(item.id));
    }
    const status = String(req.body.status || '');
    if (!units.STATUSES.includes(status)) {
      flash(req, 'Choose a valid status.', 'error');
      return res.redirect(backToItem(item.id));
    }
    // The note explains why it's out of service; it's cleared when the item goes back in service.
    const note = status === 'available' ? null : String(req.body.status_note || '').trim().slice(0, 500) || null;
    db.prepare('UPDATE items SET status = ?, status_note = ? WHERE id = ?').run(status, note, item.id);
    flash(req, `${item.name} is now ${STATUS_LABELS[status]}.`);
    res.redirect(backToItem(item.id));
  });

  // Bulk (quantity-only) items keep the one-click Retire; tracked-unit items manage each unit individually.
  router.delete('/:id(\\d+)', adminOnly, (req, res) => {
    // Retire rather than hard-delete, so reservation history is preserved.
    db.prepare("UPDATE items SET status = 'retired' WHERE id = ?").run(req.params.id);
    res.redirect('/items');
  });

  // ---- Photo (admin) ----
  router.post('/:id(\\d+)/image', adminOnly, (req, res, next) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).render('error', { title: 'Not found', message: 'Item not found.' });
    upload.single('image')(req, res, async (err) => {
      if (err) {
        flash(req, err.code === 'LIMIT_FILE_SIZE' ? 'That image is too large (40 MB max).' : 'Upload failed.', 'error');
        return res.redirect(backToItem(item.id));
      }
      if (!req.file) {
        flash(req, 'Choose a JPEG, PNG, WebP, or GIF image.', 'error');
        return res.redirect(backToItem(item.id));
      }
      let filename;
      try {
        const { data, ext } = await shrinkImage(req.file.buffer);
        filename = `${item.id}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
        await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), data);
      } catch (e) {
        flash(req, "Couldn't read that image. Try a JPEG or PNG.", 'error');
        return res.redirect(backToItem(item.id));
      }
      db.prepare('UPDATE items SET image_url = ? WHERE id = ?').run(`/uploads/items/${filename}`, item.id);
      removeUpload(item.image_url);
      flash(req, 'Photo updated.');
      res.redirect(backToItem(item.id));
    });
  });

  router.delete('/:id(\\d+)/image', adminOnly, (req, res) => {
    const item = getItem(req.params.id);
    if (item) {
      db.prepare('UPDATE items SET image_url = NULL WHERE id = ?').run(item.id);
      removeUpload(item.image_url);
      flash(req, 'Photo removed.');
    }
    res.redirect(backToItem(req.params.id));
  });

  // ---- Components checklist (admin) ----
  router.post('/:id(\\d+)/components', adminOnly, (req, res) => {
    const name = (req.body.name || '').trim();
    if (name) {
      const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM item_components WHERE item_id = ?').get(req.params.id).m;
      db.prepare('INSERT INTO item_components (item_id, name, quantity, sort_order) VALUES (?, ?, ?, ?)').run(
        req.params.id,
        name,
        Math.max(1, parseInt(req.body.quantity, 10) || 1),
        max + 1
      );
    }
    res.redirect(backToItem(req.params.id, '#components'));
  });

  router.put('/:id(\\d+)/components/:cid(\\d+)', adminOnly, (req, res) => {
    const name = (req.body.name || '').trim();
    if (name) {
      db.prepare('UPDATE item_components SET name = ?, quantity = ? WHERE id = ? AND item_id = ?').run(
        name,
        Math.max(1, parseInt(req.body.quantity, 10) || 1),
        req.params.cid,
        req.params.id
      );
    }
    res.redirect(backToItem(req.params.id, '#components'));
  });

  router.post('/:id(\\d+)/components/:cid(\\d+)/move', adminOnly, (req, res) => {
    const list = components(req.params.id);
    const i = list.findIndex((c) => c.id === Number(req.params.cid));
    const j = req.body.dir === 'up' ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) {
      [list[i], list[j]] = [list[j], list[i]];
      const upd = db.prepare('UPDATE item_components SET sort_order = ? WHERE id = ?');
      db.transaction(() => list.forEach((c, n) => upd.run(n + 1, c.id)))();
    }
    res.redirect(backToItem(req.params.id, '#components'));
  });

  router.delete('/:id(\\d+)/components/:cid(\\d+)', adminOnly, (req, res) => {
    db.prepare('DELETE FROM item_components WHERE id = ? AND item_id = ?').run(req.params.cid, req.params.id);
    res.redirect(backToItem(req.params.id, '#components'));
  });

  // ---- Units of a 'units' item (admin) ----
  router.post('/:id(\\d+)/units', adminOnly, (req, res) => {
    const item = getItem(req.params.id);
    if (!item || item.kind !== 'units') return res.redirect(backToItem(req.params.id));
    const label = (req.body.label || '').trim() || units.nextLabel(db, item.id);
    try {
      db.prepare('INSERT INTO item_units (item_id, label, serial_number, notes) VALUES (?, ?, ?, ?)').run(
        item.id,
        label,
        (req.body.serial_number || '').trim() || null,
        (req.body.notes || '').trim() || null
      );
      units.syncQuantity(db, item.id);
      flash(req, `Added ${item.name} ${label}.`);
    } catch (e) {
      flash(req, `${label} already exists.`, 'error');
    }
    res.redirect(backToItem(item.id, '#units'));
  });

  router.put('/:id(\\d+)/units/:uid(\\d+)', adminOnly, (req, res) => {
    const status = units.STATUSES.includes(req.body.status) ? req.body.status : 'available';
    try {
      db.prepare('UPDATE item_units SET label = ?, serial_number = ?, status = ?, notes = ? WHERE id = ? AND item_id = ?').run(
        (req.body.label || '').trim() || '#?',
        (req.body.serial_number || '').trim() || null,
        status,
        (req.body.notes || '').trim() || null,
        req.params.uid,
        req.params.id
      );
      units.syncQuantity(db, Number(req.params.id));
      flash(req, 'Unit saved.');
    } catch (e) {
      flash(req, 'That label is already used.', 'error');
    }
    res.redirect(backToItem(req.params.id, '#units'));
  });

  router.delete('/:id(\\d+)/units/:uid(\\d+)', adminOnly, (req, res) => {
    // Units that were ever handed out are retired, so their history stays intact.
    const used = db.prepare('SELECT 1 FROM reservation_line_units WHERE unit_id = ?').get(req.params.uid);
    if (used) db.prepare("UPDATE item_units SET status = 'retired' WHERE id = ? AND item_id = ?").run(req.params.uid, req.params.id);
    else db.prepare('DELETE FROM item_units WHERE id = ? AND item_id = ?').run(req.params.uid, req.params.id);
    units.syncQuantity(db, Number(req.params.id));
    flash(req, used ? 'Unit retired (kept for history).' : 'Unit removed.');
    res.redirect(backToItem(req.params.id, '#units'));
  });

  // ---- Per-item authorization management (admin) ----
  router.post('/:id(\\d+)/authorizations', adminOnly, (req, res) => {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get((req.body.email || '').trim().toLowerCase());
    if (user) {
      db.prepare('INSERT OR IGNORE INTO item_authorizations (item_id, user_id, granted_by) VALUES (?, ?, ?)').run(
        req.params.id,
        user.id,
        req.user.id
      );
    }
    res.redirect(`/items/${req.params.id}`);
  });

  router.delete('/:id(\\d+)/authorizations/:userId', adminOnly, (req, res) => {
    db.prepare('DELETE FROM item_authorizations WHERE item_id = ? AND user_id = ?').run(req.params.id, req.params.userId);
    res.redirect(`/items/${req.params.id}`);
  });

  return router;
};

module.exports.ITEM_QUERY = ITEM_QUERY;
