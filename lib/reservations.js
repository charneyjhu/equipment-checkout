// Loading reservations with their borrower and item lines.

function load(db, id) {
  const r = db
    .prepare(
      `SELECT r.*, u.name AS user_name, u.email AS user_email, u.role AS user_role, u.time_format AS user_time_format
       FROM reservations r JOIN users u ON u.id = r.user_id WHERE r.id = ?`
    )
    .get(id);
  if (!r) return null;
  r.lines = db
    .prepare(
      `SELECT l.*, i.name AS item_name, i.kind, i.asset_tag, i.needs_approval, i.loan_period_hours,
              i.quantity AS item_quantity, i.status AS item_status
       FROM reservation_lines l JOIN items i ON i.id = l.item_id
       WHERE l.reservation_id = ? ORDER BY i.name`
    )
    .all(id);
  return r;
}

// Summary rows for list pages. `where` is a SQL fragment using named params.
function list(db, where, params = {}, limit = 300) {
  return db
    .prepare(
      `SELECT r.*, u.name AS user_name, u.email AS user_email,
        (SELECT GROUP_CONCAT(CASE WHEN l.quantity > 1 THEN l.quantity || ' × ' || i.name ELSE i.name END, ', ')
         FROM reservation_lines l JOIN items i ON i.id = l.item_id WHERE l.reservation_id = r.id) AS items_summary
       FROM reservations r JOIN users u ON u.id = r.user_id
       WHERE ${where}
       ORDER BY r.pickup_time DESC
       LIMIT ${Number(limit)}`
    )
    .all(params);
}

function lineLabel(l) {
  return `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.item_name}${l.asset_tag ? ` (${l.asset_tag})` : ''}`;
}

module.exports = { load, list, lineLabel };
