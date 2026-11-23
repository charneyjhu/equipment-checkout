// Fire-and-forget email notifications. Sending never blocks or fails a request.
const mailer = require('./mailer');
const emails = require('./emails');
const tokens = require('./tokens');
const { load } = require('./reservations');
const { baseUrl } = require('./site');

function sendSafely(db, msg) {
  mailer.send(db, msg).catch((e) => console.error('[email error]', e));
}

// kind: created | updated | cancelled | approved | denied | returned | late
function reservation(db, id, kind, extra = {}) {
  const r = load(db, id);
  if (!r) return;
  let msg;
  switch (kind) {
    case 'created': msg = emails.reservationCreated(r); break;
    case 'updated': msg = emails.reservationUpdated(r, extra.changes || []); break;
    case 'cancelled': msg = emails.reservationCancelled(r); break;
    case 'approved': msg = emails.reservationDecision(r, true); break;
    case 'denied': msg = emails.reservationDecision(r, false); break;
    case 'returned': msg = emails.itemsReturned(r, extra.lineIds || []); break;
    case 'late': msg = emails.late(r); break;
    default: return;
  }
  sendSafely(db, { to: r.user_email, ...msg });
}

// Creates a fresh one-time link and emails it.
function accountLink(db, user) {
  const isReset = !!user.activated_at;
  const raw = tokens.create(db, user.id, isReset ? 'reset' : 'activate');
  const link = `${baseUrl()}/activate/${raw}`;
  sendSafely(db, { to: user.email, ...emails.activation(user, link, isReset) });
}

module.exports = { reservation, accountLink };
