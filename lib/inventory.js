// Inventory mode: the checklist rows staff walk through, and the end-of-check report.
const fs = require('fs');
const path = require('path');
const time = require('./time');

const ISSUE_LABELS = {
  missing: 'Missing',
  damaged: 'Damaged',
  missing_components: 'Missing components',
  other: 'Other issue',
};

// Natural sort for unit labels (#2 before #10).
const unitNum = (label) => parseInt(String(label).replace('#', ''), 10) || 0;

// Every physical thing to check, grouped-ready, with current checkout info.
// Row key: "<itemId>:<unitId>" (unitId 0 = the item itself).
function rows(db) {
  const items = db
    .prepare(
      `SELECT i.*, c.name AS category_name FROM items i LEFT JOIN categories c ON c.id = i.category_id
       WHERE i.status NOT IN ('retired', 'lost') ORDER BY COALESCE(i.location, 'zzz'), c.name, i.name`
    )
    .all();
  const comps = db.prepare('SELECT name, quantity FROM item_components WHERE item_id = ? ORDER BY sort_order, id');
  const unitsOf = db.prepare("SELECT * FROM item_units WHERE item_id = ? AND status NOT IN ('retired', 'lost')");

  // What's out right now, per item (lines) and per unit (assignments).
  const outLines = db
    .prepare(
      `SELECT l.item_id, l.quantity, r.id AS reservation_id, r.return_time, u.name AS user_name
       FROM reservation_lines l JOIN reservations r ON r.id = l.reservation_id JOIN users u ON u.id = r.user_id
       WHERE r.status = 'checked_out' AND l.returned_at IS NULL ORDER BY r.return_time`
    )
    .all();
  const outUnits = db
    .prepare(
      `SELECT lu.unit_id, r.id AS reservation_id, r.return_time, u.name AS user_name
       FROM reservation_line_units lu JOIN reservation_lines l ON l.id = lu.line_id
       JOIN reservations r ON r.id = l.reservation_id JOIN users u ON u.id = r.user_id
       WHERE r.status = 'checked_out' AND l.returned_at IS NULL`
    )
    .all();
  const unitOut = new Map(outUnits.map((o) => [o.unit_id, o]));
  const now = time.now();
  const outInfo = (o, qty) =>
    o && { reservation_id: o.reservation_id, due: o.return_time, user: o.user_name, late: o.return_time < now, quantity: qty };

  const out = [];
  for (const it of items) {
    const base = {
      item_id: it.id,
      name: it.name,
      kind: it.kind,
      category: it.category_name || 'Uncategorized',
      location: it.location || 'No location',
      components: comps.all(it.id),
      maintenance: it.status === 'maintenance',
    };
    if (it.kind === 'units') {
      const us = unitsOf.all(it.id).sort((a, b) => unitNum(a.label) - unitNum(b.label));
      for (const u of us) {
        out.push({
          ...base,
          key: `${it.id}:${u.id}`,
          unit_id: u.id,
          unit_label: u.label,
          serial_number: u.serial_number,
          maintenance: base.maintenance || u.status === 'maintenance',
          out: outInfo(unitOut.get(u.id), 1),
        });
      }
    } else if (it.kind === 'bulk') {
      const lines = outLines.filter((l) => l.item_id === it.id);
      const qtyOut = lines.reduce((a, l) => a + l.quantity, 0);
      out.push({
        ...base,
        key: `${it.id}:0`,
        unit_id: 0,
        serial_number: null,
        total: it.quantity,
        qty_out: qtyOut,
        expected: Math.max(0, it.quantity - qtyOut),
        // Counted items are only "greyed out" when every one is out.
        out: qtyOut >= it.quantity && lines.length ? outInfo(lines[0], qtyOut) : null,
        partial_out: qtyOut > 0 && qtyOut < it.quantity ? outInfo(lines[0], qtyOut) : null,
      });
    } else {
      const line = outLines.find((l) => l.item_id === it.id);
      out.push({ ...base, key: `${it.id}:0`, unit_id: 0, serial_number: it.serial_number, out: outInfo(line, 1) });
    }
  }
  return out;
}

function checksFor(db, sessionId) {
  return db
    .prepare(
      `SELECT c.*, u.name AS checked_by_name FROM inventory_checks c LEFT JOIN users u ON u.id = c.checked_by
       WHERE c.session_id = ?`
    )
    .all(sessionId)
    .map((c) => ({ ...c, key: `${c.item_id}:${c.unit_id}`, missing_components: c.missing_components ? JSON.parse(c.missing_components) : [] }));
}

// Final state of every row: present | issue | out | not_checked (+ shortfall for counted items).
function resolve(db, sessionId) {
  const checks = new Map(checksFor(db, sessionId).map((c) => [c.key, c]));
  return rows(db).map((r) => {
    const c = checks.get(r.key);
    let result = 'not_checked';
    if (c && c.status === 'issue') result = 'issue';
    else if (c) result = 'present';
    else if (r.out) result = 'out';
    const shortfall = r.kind === 'bulk' && c && c.counted != null && c.counted < r.expected ? r.expected - c.counted : 0;
    return { ...r, check: c || null, result, shortfall };
  });
}

function summarize(resolved) {
  const s = {
    total: resolved.length,
    present: 0,
    issues: 0,
    out: 0,
    late: 0,
    not_checked: 0,
    short_counts: 0,
    by_issue: Object.fromEntries(Object.keys(ISSUE_LABELS).map((k) => [k, 0])),
  };
  for (const r of resolved) {
    if (r.result === 'present') s.present++;
    if (r.result === 'issue') { s.issues++; s.by_issue[r.check.issue_type || 'other']++; }
    if (r.out || r.partial_out) { s.out++; if ((r.out || r.partial_out).late) s.late++; }
    if (r.result === 'not_checked') s.not_checked++;
    if (r.shortfall) s.short_counts++;
  }
  return s;
}

function statusText(r) {
  if (r.result === 'issue') return ISSUE_LABELS[r.check.issue_type] || 'Issue';
  if (r.result === 'present') return r.shortfall ? `Counted short by ${r.shortfall}` : 'Present';
  if (r.result === 'out') return r.out.late ? 'Checked out (overdue)' : 'Checked out';
  return 'Not checked';
}

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (cells) => cells.map(csvCell).join(',');

function buildCsv(session, resolved, summary) {
  const out = [
    csvRow(['PCM Equipment Checkout: inventory report']),
    csvRow(['Started', time.fmt(session.started_at), 'by', session.started_by_name || '']),
    csvRow(['Completed', time.fmt(session.completed_at), 'by', session.completed_by_name || '']),
    csvRow(['Rows checked', summary.total - summary.not_checked - summary.out, 'of', summary.total]),
    csvRow(['Present', summary.present]),
    csvRow(['Issues', summary.issues, ...Object.entries(summary.by_issue).flatMap(([k, n]) => [ISSUE_LABELS[k], n])]),
    csvRow(['Checked out', summary.out, 'Overdue', summary.late]),
    csvRow(['Counted short', summary.short_counts]),
    csvRow(['Not checked', summary.not_checked]),
    '',
    csvRow(['Location', 'Category', 'Item', 'Unit', 'Serial number', 'Status', 'Expected on shelf', 'Counted',
      'Missing components', 'Notes', 'Checked out to', 'Reservation', 'Due back', 'Checked by', 'Checked at']),
  ];
  for (const r of resolved) {
    const o = r.out || r.partial_out;
    out.push(csvRow([
      r.location, r.category, r.name, r.unit_label || '', r.serial_number || '', statusText(r),
      r.kind === 'bulk' ? r.expected : '', r.check && r.check.counted != null ? r.check.counted : '',
      r.check ? r.check.missing_components.join('; ') : '', r.check ? r.check.note || '' : '',
      o ? `${o.user}${o.quantity > 1 ? ` (${o.quantity})` : ''}` : '', o ? `#${o.reservation_id}` : '', o ? time.fmt(o.due) : '',
      r.check ? r.check.checked_by_name || '' : '', r.check ? time.fmt(r.check.checked_at) : '',
    ]));
  }
  return '﻿' + out.join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8 correctly
}

function reportDir() {
  return process.env.INVENTORY_REPORT_DIR || path.join(__dirname, '..', 'reports', 'inventory');
}

function writeCsv(session, csv) {
  const dir = reportDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = session.completed_at.replace(' ', '_').replace(':', '');
  const file = path.join(dir, `inventory-${stamp}-${session.id}.csv`);
  fs.writeFileSync(file, csv);
  return file;
}

module.exports = { rows, checksFor, resolve, summarize, statusText, buildCsv, writeCsv, ISSUE_LABELS };
