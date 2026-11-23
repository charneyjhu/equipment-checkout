// Email templates. Each returns { subject, text, html }.
const time = require('./time');
const { SITE_NAME, baseUrl } = require('./site');
const { lineLabel } = require('./reservations');

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const h24 = (r) => r.user_time_format === '24';

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';

// blocks: string (paragraph) | {rows: [[k, v]]} | {list: [str]} | {link, label}
function compose(subject, blocks) {
  const text = [];
  const html = [];
  for (const b of blocks) {
    if (!b) continue;
    if (typeof b === 'string') {
      text.push(b);
      html.push(`<p>${esc(b)}</p>`);
    } else if (b.rows) {
      text.push(b.rows.map(([k, v]) => `${k}: ${v}`).join('\n'));
      html.push(
        `<table style="border-collapse:collapse">${b.rows
          .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#666">${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`)
          .join('')}</table>`
      );
    } else if (b.list) {
      text.push(b.list.map((x) => `  • ${x}`).join('\n'));
      html.push(`<ul>${b.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    } else if (b.link) {
      text.push(`${b.label}:\n${b.link}`);
      html.push(
        `<p><a href="${esc(b.link)}" style="background:#1d5b9c;color:#fff;padding:9px 16px;border-radius:4px;text-decoration:none;display:inline-block">${esc(b.label)}</a></p>`
      );
    }
  }
  text.push(`— ${SITE_NAME}`);
  html.push(`<p style="color:#666">— ${esc(SITE_NAME)}</p>`);
  return {
    subject,
    text: text.join('\n\n'),
    html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.45;color:#1c1c1c;max-width:560px">${html.join('\n')}</div>`,
  };
}

const resUrl = (r) => `${baseUrl()}/reservations/${r.id}`;
const timesRows = (r) => ({
  rows: [
    ['Reservation', `#${r.id}`],
    ['Pickup', time.fmt(r.pickup_time, h24(r))],
    ['Return by', time.fmt(r.return_time, h24(r))],
  ],
});
const itemsList = (lines) => ({ list: lines.map(lineLabel) });

function activation(user, link, isReset) {
  return compose(isReset ? `Reset your ${SITE_NAME} password` : `Activate your ${SITE_NAME} account`, [
    `Hi ${firstName(user.name)},`,
    isReset
      ? 'Use the link below to set a new password for your account.'
      : `An account has been created for you on ${SITE_NAME}, where you can reserve and check out equipment. Use the link below to choose your password and activate your account.`,
    { link, label: isReset ? 'Set a new password' : 'Activate account & set password' },
    `Your login email is ${user.email}. This link expires in 7 days.`,
  ]);
}

function reservationCreated(r) {
  const pending = r.status === 'pending';
  return compose(
    pending ? `Reservation #${r.id} received: awaiting approval` : `Reservation #${r.id} confirmed`,
    [
      `Hi ${firstName(r.user_name)},`,
      pending
        ? "We received your reservation. One or more items need staff approval, so we'll email you as soon as it's reviewed."
        : 'Your reservation is confirmed.',
      timesRows(r),
      itemsList(r.lines),
      { link: resUrl(r), label: 'View reservation, change pickup time, or cancel' },
      'Please pick up and return items while the checkout center is open.',
    ]
  );
}

function reservationUpdated(r, changes) {
  return compose(`Reservation #${r.id} updated`, [
    `Hi ${firstName(r.user_name)},`,
    'Your reservation was changed:',
    { list: changes },
    r.status === 'pending' ? 'This reservation now needs staff approval. We will email you once it is reviewed.' : null,
    timesRows(r),
    itemsList(r.lines),
    { link: resUrl(r), label: 'View reservation, change pickup time, or cancel' },
  ]);
}

function reservationCancelled(r) {
  return compose(`Reservation #${r.id} cancelled`, [
    `Hi ${firstName(r.user_name)},`,
    `Reservation #${r.id} (pickup ${time.fmt(r.pickup_time, h24(r))}) has been cancelled.`,
    itemsList(r.lines),
    { link: resUrl(r), label: 'View reservation' },
  ]);
}

function reservationDecision(r, approved) {
  return compose(approved ? `Reservation #${r.id} approved` : `Reservation #${r.id} was not approved`, [
    `Hi ${firstName(r.user_name)},`,
    approved
      ? 'Good news: your reservation has been approved.'
      : 'Unfortunately your reservation was not approved. Contact the checkout center if you have questions.',
    timesRows(r),
    itemsList(r.lines),
    { link: resUrl(r), label: approved ? 'View reservation, change pickup time, or cancel' : 'View reservation' },
  ]);
}

function itemsReturned(r, returnedIds) {
  const returned = r.lines.filter((l) => returnedIds.includes(l.id));
  const remaining = r.lines.filter((l) => !l.returned_at);
  return compose(`Items returned: reservation #${r.id}`, [
    `Hi ${firstName(r.user_name)},`,
    'We checked in:',
    itemsList(returned),
    remaining.length
      ? `Still checked out (due ${time.fmt(r.return_time, h24(r))}):`
      : 'Everything on this reservation has been returned. Thank you!',
    remaining.length ? itemsList(remaining) : null,
    { link: resUrl(r), label: 'View reservation' },
  ]);
}

function late(r) {
  const out = r.lines.filter((l) => !l.returned_at);
  return compose(`Overdue: reservation #${r.id} was due ${time.fmt(r.return_time, h24(r))}`, [
    `Hi ${firstName(r.user_name)},`,
    `These items were due back at ${time.fmt(r.return_time, h24(r))} and haven't been returned yet. Please bring them back to the checkout center as soon as possible.`,
    itemsList(out),
    { link: resUrl(r), label: 'View reservation' },
  ]);
}

module.exports = {
  activation,
  reservationCreated,
  reservationUpdated,
  reservationCancelled,
  reservationDecision,
  itemsReturned,
  late,
};
