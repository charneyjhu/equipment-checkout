// Individually tracked units of a 'units' item (e.g. Mic Stand #1–#10). Users only
// see a quantity; staff assign specific units when handing items out.

// Item/unit statuses an admin can set. Anything but 'available' takes it out of circulation.
const STATUSES = ['available', 'maintenance', 'retired', 'lost'];
const isBlocked = (status) => status !== 'available' && STATUSES.includes(status);

// Checkout notes are stored one per line.
const noteLines = (text) =>
  String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

// Natural order: #2 before #10.
const UNIT_ORDER = "CAST(LTRIM(u.label, '#') AS INTEGER), u.label";

// Units handed out on reservations that are still out.
const OUT_UNITS = `
  SELECT lu.unit_id, r.id AS reservation_id, r.return_time, us.name AS user_name
  FROM reservation_line_units lu
  JOIN reservation_lines l ON l.id = lu.line_id
  JOIN reservations r ON r.id = l.reservation_id
  JOIN users us ON us.id = r.user_id
  WHERE r.status = 'checked_out' AND l.returned_at IS NULL`;

// Bookable quantity = units in service (not maintenance/retired/lost).
function syncQuantity(db, itemId) {
  db.prepare(
    `UPDATE items SET quantity = (SELECT COUNT(*) FROM item_units WHERE item_id = ? AND status = 'available')
     WHERE id = ? AND kind = 'units'`
  ).run(itemId, itemId);
}

// All non-retired units with who has them right now (staff view).
function forItem(db, itemId, { includeRetired = false } = {}) {
  return db
    .prepare(
      `SELECT u.*, o.reservation_id AS out_reservation_id, o.return_time AS out_due, o.user_name AS out_user
       FROM item_units u LEFT JOIN (${OUT_UNITS}) o ON o.unit_id = u.id
       WHERE u.item_id = ? ${includeRetired ? '' : "AND u.status != 'retired'"}
       ORDER BY ${UNIT_ORDER}`
    )
    .all(itemId);
}

// Units that can be handed out now.
function free(db, itemId) {
  return db
    .prepare(
      `SELECT u.* FROM item_units u
       WHERE u.item_id = ? AND u.status = 'available' AND u.id NOT IN (SELECT unit_id FROM (${OUT_UNITS}))
       ORDER BY ${UNIT_ORDER}`
    )
    .all(itemId);
}

// Next label for a new unit: "#<max + 1>".
function nextLabel(db, itemId) {
  const row = db
    .prepare("SELECT MAX(CAST(LTRIM(label, '#') AS INTEGER)) AS n FROM item_units WHERE item_id = ?")
    .get(itemId);
  return `#${(row.n || 0) + 1}`;
}

module.exports = { STATUSES, isBlocked, noteLines, syncQuantity, forItem, free, nextLabel };
