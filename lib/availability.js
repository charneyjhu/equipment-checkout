// Inventory math. Every item has a quantity (1 for individually tracked items,
// N for fungible "bulk" items like XLR cables). A reservation line holds `quantity`
// units from pickup to return. Pending, confirmed, and checked-out reservations
// all hold stock; an overdue checkout keeps holding it until it's actually returned.
// Reservations of the same unit need BUFFER_MINUTES between one's return and the next pickup.
const time = require('./time');
const { isBlocked } = require('./units');

const BUFFER_MINUTES = 15;
const shift = (s, minutes) => time.toStore(new Date(time.parse(s).getTime() + minutes * 60 * 1000));

module.exports = function (db) {
  const bookedStmt = db.prepare(`
    SELECT COALESCE(SUM(l.quantity), 0) AS n
    FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id
    WHERE l.item_id = @item AND r.id != @exclude AND l.returned_at IS NULL AND (
      (r.status IN ('pending', 'confirmed') AND r.pickup_time < @endB AND r.return_time > @startB)
      OR (r.status = 'checked_out'
          AND COALESCE(r.picked_up_at, r.pickup_time) < @endB
          AND MAX(r.return_time, @now) > @startB)
    )`);

  const outStmt = db.prepare(`
    SELECT COALESCE(SUM(l.quantity), 0) AS n
    FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id
    WHERE l.item_id = ? AND r.id != ? AND r.status = 'checked_out' AND l.returned_at IS NULL`);

  // Units of an item held by other reservations during [start, end), counting the
  // turnaround buffer on both sides.
  function booked(itemId, start, end, excludeId) {
    return bookedStmt.get({
      item: itemId,
      exclude: excludeId || -1,
      startB: shift(start, -BUFFER_MINUTES),
      endB: shift(end, BUFFER_MINUTES),
      now: time.now(),
    }).n;
  }

  // Units physically out of the building right now.
  function outNow(itemId, excludeId) {
    return outStmt.get(itemId, excludeId || -1).n;
  }

  // lines: [{ item, quantity }] -> array of human-readable problems
  function checkLines(lines, start, end, excludeId) {
    const errors = [];
    for (const { item, quantity } of lines) {
      if (isBlocked(item.status)) {
        errors.push(`${item.name} is not available right now (${item.status}).`);
        continue;
      }
      const free = item.quantity - booked(item.id, start, end, excludeId);
      if (quantity > free) {
        errors.push(
          free <= 0
            ? `${item.name} is already reserved for that time (we need ${BUFFER_MINUTES} minutes between reservations).`
            : `Only ${free} × ${item.name} available for that time (you asked for ${quantity}).`
        );
      }
    }
    return errors;
  }

  return { booked, outNow, checkLines, BUFFER_MINUTES };
};
