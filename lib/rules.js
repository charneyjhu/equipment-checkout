const time = require('./time');

// Validates pickup/return times for a reservation. Staff (workers/admins) can
// override the open-hours and loan-length rules, e.g. for walk-ups or extensions.
// `h24` only affects how times are written in error messages.
function validateTimes({ pickupStr, returnStr, loanHours, staff, hours, requireFuturePickup = true, h24 = false }) {
  const errors = [];
  const f = (d) => time.fmt(d, h24);
  const pickup = time.parse(pickupStr);
  if (!pickup) return { errors: ['Choose a pickup date and time.'] };

  let ret = returnStr ? time.parse(returnStr) : null;
  if (returnStr && !ret) errors.push('The return time is not valid.');

  const latest = hours.latestReturn(pickup, loanHours);
  if (!ret) ret = latest;

  if (!time.onSlot(pickup) || !time.onSlot(ret)) {
    errors.push(`Pickup and return times must be on the quarter hour (:00, :15, :30, or :45).`);
  }

  if (!staff) {
    if (requireFuturePickup && pickup < new Date(Date.now() - 5 * 60 * 1000)) {
      errors.push('Pickup time must be in the future.');
    }
    if (!hours.isOpenAt(pickup)) {
      errors.push(`The checkout center is closed at ${f(pickup)}. Choose a pickup time during open hours.`);
    }
    if (!hours.isOpenAt(ret)) {
      errors.push(`The checkout center is closed at ${f(ret)}. Choose a return time during open hours.`);
    }
    if (ret > latest) {
      errors.push(`These items are due back by ${f(latest)}. Choose a return time at or before then.`);
    }
  }
  if (ret <= pickup) errors.push('Return time must be after pickup time.');

  return { errors, pickup, ret, latest };
}

module.exports = { validateTimes };
