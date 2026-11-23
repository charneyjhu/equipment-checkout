const time = require('./time');

// Validates pickup/return times for a reservation. Staff (workers/admins) can
// override the open-hours and loan-length rules, e.g. for walk-ups or extensions.
function validateTimes({ pickupStr, returnStr, loanHours, staff, hours, requireFuturePickup = true }) {
  const errors = [];
  const pickup = time.parse(pickupStr);
  if (!pickup) return { errors: ['Choose a pickup time.'] };

  let ret = returnStr ? time.parse(returnStr) : null;
  if (returnStr && !ret) errors.push('The return time is not valid.');

  const latest = hours.latestReturn(pickup, loanHours);
  if (!ret) ret = latest;

  if (!staff) {
    if (requireFuturePickup && pickup < new Date(Date.now() - 5 * 60 * 1000)) {
      errors.push('Pickup time must be in the future.');
    }
    if (!hours.isOpenAt(pickup)) {
      errors.push(`The checkout center is closed at ${time.fmt(pickup)}. Choose a pickup time during open hours.`);
    }
    if (!hours.isOpenAt(ret)) {
      errors.push(`The checkout center is closed at ${time.fmt(ret)}. Choose a return time during open hours.`);
    }
    if (ret > latest) {
      errors.push(`The latest return time for these items is ${time.fmt(latest)}.`);
    }
  }
  if (ret <= pickup) errors.push('Return time must be after pickup time.');

  return { errors, pickup, ret, latest };
}

module.exports = { validateTimes };
