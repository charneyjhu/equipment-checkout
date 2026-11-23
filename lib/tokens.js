// One-time links for account activation / password reset. Only a SHA-256 hash of
// the token is stored, so a leaked database can't be used to take over accounts.
const crypto = require('crypto');
const time = require('./time');

const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function create(db, userId, purpose, days = 7) {
  const raw = crypto.randomBytes(32).toString('base64url');
  const now = time.now();
  // Any older unused link for this user stops working.
  db.prepare('UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, userId);
  const expires = time.toStore(new Date(Date.now() + days * 24 * 3600 * 1000));
  db.prepare(
    'INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, hash(raw), purpose, expires, now);
  return raw;
}

function find(db, raw) {
  return db
    .prepare(
      `SELECT t.*, u.name AS user_name, u.email AS user_email, u.active AS user_active
       FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > ?`
    )
    .get(hash(raw), time.now());
}

function consume(db, id) {
  db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(time.now(), id);
}

module.exports = { create, find, consume };
