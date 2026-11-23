// Sends email over SMTP when SMTP_HOST is configured. Every message is also
// recorded in the email_log table (viewable at Admin → Email Log). Without SMTP
// settings, messages are only logged — handy for testing.
const nodemailer = require('nodemailer');
const time = require('./time');

let transport;
function getTransport() {
  if (transport !== undefined) return transport;
  transport = process.env.SMTP_HOST
    ? nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      })
    : null;
  return transport;
}

async function send(db, { to, subject, text, html }) {
  const info = db
    .prepare(
      'INSERT INTO email_log (to_addr, subject, body_text, body_html, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(to, subject, text, html, 'queued', time.now());
  const id = info.lastInsertRowid;
  const t = getTransport();
  if (!t) {
    db.prepare("UPDATE email_log SET status = 'logged' WHERE id = ?").run(id);
    console.log(`[email logged, SMTP not configured] To: ${to} | ${subject}`);
    return;
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
    db.prepare("UPDATE email_log SET status = 'sent' WHERE id = ?").run(id);
  } catch (e) {
    db.prepare("UPDATE email_log SET status = 'failed', error = ? WHERE id = ?").run(String(e.message || e), id);
    console.error(`[email failed] To: ${to} | ${subject}:`, e.message || e);
  }
}

module.exports = { send };
