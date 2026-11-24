// Inventory mode: staff walk the rooms with a shared checklist, then generate a report.
const express = require('express');
const fs = require('fs');
const path = require('path');
const time = require('../lib/time');
const inv = require('../lib/inventory');
const { requireRole, flash } = require('../middleware/auth');

const ISSUE_TYPES = Object.keys(inv.ISSUE_LABELS);

module.exports = function (db) {
  const router = express.Router();
  router.use(requireRole('admin', 'worker'));

  const getSession = (id) =>
    db
      .prepare(
        `SELECT s.*, a.name AS started_by_name, b.name AS completed_by_name FROM inventory_sessions s
         LEFT JOIN users a ON a.id = s.started_by LEFT JOIN users b ON b.id = s.completed_by WHERE s.id = ?`
      )
      .get(id);
  const openSession = () => db.prepare("SELECT id FROM inventory_sessions WHERE status = 'in_progress' ORDER BY id DESC LIMIT 1").get();
  const notFound = (res) => res.status(404).render('error', { title: 'Not found', message: 'Inventory check not found.' });

  // ---- Overview: current check + past reports ----
  router.get('/', (req, res) => {
    const open = openSession();
    const past = db
      .prepare(
        `SELECT s.*, a.name AS started_by_name, b.name AS completed_by_name FROM inventory_sessions s
         LEFT JOIN users a ON a.id = s.started_by LEFT JOIN users b ON b.id = s.completed_by
         WHERE s.status = 'completed' ORDER BY s.id DESC LIMIT 100`
      )
      .all()
      .map((s) => ({ ...s, summary: s.summary_json ? JSON.parse(s.summary_json) : null }));
    res.render('inventory/index', { title: 'Inventory', open: open ? getSession(open.id) : null, past });
  });

  router.post('/start', (req, res) => {
    const open = openSession();
    if (open) return res.redirect(`/inventory/${open.id}`);
    const info = db
      .prepare('INSERT INTO inventory_sessions (started_by, started_at) VALUES (?, ?)')
      .run(req.user.id, time.now());
    res.redirect(`/inventory/${info.lastInsertRowid}`);
  });

  // ---- The checklist ----
  router.get('/:id(\\d+)', (req, res) => {
    const s = getSession(req.params.id);
    if (!s) return notFound(res);
    if (s.status !== 'in_progress') return res.redirect(`/inventory/${s.id}/report`);
    const rows = inv.rows(db);
    const locations = [...new Set(rows.map((r) => r.location))];
    res.render('inventory/check', {
      title: 'Inventory check',
      s,
      rows,
      locations,
      checks: Object.fromEntries(inv.checksFor(db, s.id).map((c) => [c.key, c])),
      issueLabels: inv.ISSUE_LABELS,
    });
  });

  // Current checks (polled so several people can work at once).
  router.get('/:id(\\d+)/checks', (req, res) => {
    const s = getSession(req.params.id);
    if (!s) return res.status(404).json({ error: 'not found' });
    res.json({ status: s.status, checks: inv.checksFor(db, s.id) });
  });

  // Save one row: { item_id, unit_id, status: present|issue|clear, issue_type, note, counted, missing_components[] }
  router.post('/:id(\\d+)/check', (req, res) => {
    const s = getSession(req.params.id);
    if (!s || s.status !== 'in_progress') return res.status(409).json({ error: 'This inventory check is closed.' });
    const b = req.body || {};
    const itemId = Number(b.item_id);
    const unitId = Number(b.unit_id) || 0;
    const item = db.prepare('SELECT id, kind FROM items WHERE id = ?').get(itemId);
    if (!item) return res.status(400).json({ error: 'Unknown item.' });
    if (unitId && !db.prepare('SELECT 1 FROM item_units WHERE id = ? AND item_id = ?').get(unitId, itemId)) {
      return res.status(400).json({ error: 'Unknown unit.' });
    }

    if (b.status === 'clear') {
      db.prepare('DELETE FROM inventory_checks WHERE session_id = ? AND item_id = ? AND unit_id = ?').run(s.id, itemId, unitId);
      return res.json({ ok: true, check: null });
    }
    const status = b.status === 'issue' ? 'issue' : 'present';
    const issueType = status === 'issue' ? (ISSUE_TYPES.includes(b.issue_type) ? b.issue_type : 'other') : null;
    const missing = status === 'issue' && Array.isArray(b.missing_components)
      ? b.missing_components.map(String).map((x) => x.slice(0, 200)).slice(0, 50)
      : [];
    const note = String(b.note || '').trim().slice(0, 2000) || null;
    const counted = item.kind === 'bulk' && b.counted !== '' && b.counted != null && !isNaN(Number(b.counted))
      ? Math.max(0, Math.floor(Number(b.counted)))
      : null;

    db.prepare(
      `INSERT INTO inventory_checks (session_id, item_id, unit_id, status, issue_type, missing_components, note, counted, checked_by, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (session_id, item_id, unit_id) DO UPDATE SET
         status = excluded.status, issue_type = excluded.issue_type, missing_components = excluded.missing_components,
         note = excluded.note, counted = excluded.counted, checked_by = excluded.checked_by, checked_at = excluded.checked_at`
    ).run(s.id, itemId, unitId, status, issueType, missing.length ? JSON.stringify(missing) : null, note, counted, req.user.id, time.now());

    const check = inv.checksFor(db, s.id).find((c) => c.item_id === itemId && c.unit_id === unitId);
    res.json({ ok: true, check });
  });

  // ---- Finish: freeze the results into a report + CSV ----
  router.post('/:id(\\d+)/finish', (req, res) => {
    const s = getSession(req.params.id);
    if (!s) return notFound(res);
    if (s.status !== 'in_progress') return res.redirect(`/inventory/${s.id}/report`);

    const now = time.now();
    db.prepare("UPDATE inventory_sessions SET status = 'completed', completed_by = ?, completed_at = ? WHERE id = ?").run(
      req.user.id,
      now,
      s.id
    );
    const done = getSession(s.id);
    const resolved = inv.resolve(db, s.id);
    const summary = inv.summarize(resolved);
    let reportPath = null;
    try {
      reportPath = inv.writeCsv(done, inv.buildCsv(done, resolved, summary));
    } catch (e) {
      console.error('[inventory] could not save CSV:', e);
      flash(req, 'The report was generated, but the CSV file could not be saved on the server. Download it from this page instead.', 'error');
    }
    // Freeze the report as it was at completion (later checkouts/returns don't change it).
    db.prepare('UPDATE inventory_sessions SET summary_json = ?, report_path = ? WHERE id = ?').run(
      JSON.stringify({ ...summary, rows: resolved }),
      reportPath,
      s.id
    );
    if (reportPath) flash(req, 'Inventory complete. The report was saved.');
    res.redirect(`/inventory/${s.id}/report`);
  });

  router.post('/:id(\\d+)/abandon', requireRole('admin'), (req, res) => {
    db.prepare("UPDATE inventory_sessions SET status = 'abandoned', completed_by = ?, completed_at = ? WHERE id = ? AND status = 'in_progress'").run(
      req.user.id,
      time.now(),
      req.params.id
    );
    flash(req, 'Inventory check discarded.');
    res.redirect('/inventory');
  });

  // ---- Report ----
  function frozen(s) {
    const data = s.summary_json ? JSON.parse(s.summary_json) : null;
    return data && data.rows ? data : null;
  }

  router.get('/:id(\\d+)/report', (req, res) => {
    const s = getSession(req.params.id);
    if (!s) return notFound(res);
    if (s.status === 'in_progress') return res.redirect(`/inventory/${s.id}`);
    const data = frozen(s);
    if (!data) return notFound(res);
    const rows = data.rows;
    res.render('inventory/report', {
      title: 'Inventory report',
      s,
      summary: data,
      issues: rows.filter((r) => r.result === 'issue' || r.shortfall || (r.check && r.check.note)),
      outRows: rows.filter((r) => r.out || r.partial_out),
      notChecked: rows.filter((r) => r.result === 'not_checked'),
      statusText: inv.statusText,
      issueLabels: inv.ISSUE_LABELS,
      savedAs: s.report_path ? path.basename(s.report_path) : null,
    });
  });

  router.get('/:id(\\d+)/report.csv', (req, res) => {
    const s = getSession(req.params.id);
    const data = s && frozen(s);
    if (!data) return notFound(res);
    const csv = s.report_path && fs.existsSync(s.report_path) ? fs.readFileSync(s.report_path) : inv.buildCsv(s, data.rows, data);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${s.report_path ? path.basename(s.report_path) : `inventory-${s.id}.csv`}"`);
    res.send(csv);
  });

  return router;
};
