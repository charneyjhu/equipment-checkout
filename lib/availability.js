// Inventory math. Every item has a quantity (1 for individually tracked items,
// N for fungible "bulk" items like XLR cables). A reservation line holds `quantity`
// units from pickup to return. Pending, confirmed, and checked-out reservations
// all hold stock; an overdue checkout keeps holding it until it's actually returned.
const time = require('./time');

module.exports = function (db) {
  const bookedStmt = db.prepare(`
    SELECT COALESCE(SUM(l.quantity), 0) AS n
    FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id
    WHERE l.item_id = @item AND r.id != @exclude AND l.returned_at IS NULL AND (
      (r.status IN ('pending', 'confirmed') AND r.pickup_time < @end AND r.return_time > @start)
      OR (r.status = 'checked_out'
          AND COALESCE(r.picked_up_at, r.pickup_time) < @end
          AND MAX(r.return_time, @now) > @start)
    )`);

  const outStmt = db.prepare(`
    SELECT COALESCE(SUM(l.quantity), 0) AS n
    FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id
    WHERE l.item_id = ? AND r.id != ? AND r.status = 'checked_out' AND l.returned_at IS NULL`);

  // Units of an item held by other reservations during [start, end).
  function booked(itemId, start, end, excludeId) {
    return bookedStmt.get({ item: itemId, exclude: excludeId || -1, start, end, now: time.now() }).n;
  }

  // Units physically out of the building right now.
  function outNow(itemId, excludeId) {
    return outStmt.get(itemId, excludeId || -1).n;
  }

  // lines: [{ item, quantity }] -> array of human-readable problems
  function checkLines(lines, start, end, excludeId) {
    const errors = [];
    for (const { item, quantity } of lines) {
      if (item.status === 'maintenance' || item.status === 'retired') {
        errors.push(`${item.name} is not available right now (${item.status}).`);
        continue;
      }
      const free = item.quantity - booked(item.id, start, end, excludeId);
      if (quantity > free) {
        errors.push(
          free <= 0
            ? `${item.name} is already reserved for that time.`
            : `Only ${free} × ${item.name} available for that time (you asked for ${quantity}).`
        );
      }
    }
    return errors;
  }

  return { booked, outNow, checkLines };
};
