const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'checkout.sqlite3');
const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const SCHEMA_VERSION = 10; // v6 (inventory_*) and v9 (pages) only add tables, created by schema.sql

const tableExists = (name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
const addColumn = (table, col, def) => {
  if (!hasColumn(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};

// ---- Migration from the original (v1) schema ----
const version = db.pragma('user_version', { simple: true });
if (version < 2 && tableExists('users')) {
  // Snapshot before changing anything.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(DB_PATH), `backup-before-v2-${stamp}.sqlite3`);
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  console.log(`Migrating database to v2 (backup saved to ${backup})`);

  db.transaction(() => {
    addColumn('users', 'activated_at', 'TEXT');
    db.exec('UPDATE users SET activated_at = created_at WHERE activated_at IS NULL');

    addColumn('categories', 'staff_only', 'INTEGER NOT NULL DEFAULT 0');

    addColumn('items', 'needs_approval', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('items', 'kind', "TEXT NOT NULL DEFAULT 'unique'");
    addColumn('items', 'quantity', 'INTEGER NOT NULL DEFAULT 1');
    db.exec("UPDATE items SET status = 'available' WHERE status IN ('checked_out', 'reserved')");

    // v1 reservations were one item each and checkouts were separate; both are
    // replaced by multi-item reservations. (Old rows are kept in the backup.)
    if (tableExists('reservations') && hasColumn('reservations', 'item_id')) {
      db.exec('DROP TABLE IF EXISTS checkouts');
      db.exec('DROP TABLE reservations');
    }
  })();
}

// v3: per-user display preferences.
if (db.pragma('user_version', { simple: true }) < 3 && tableExists('users')) {
  addColumn('users', 'time_format', "TEXT NOT NULL DEFAULT '12'");
  addColumn('users', 'theme', "TEXT NOT NULL DEFAULT 'system'");
}

// v4: item location, staff notes, 'units' kind (+ item_units, item_components,
// reservation_line_units tables, created by schema.sql below).
if (db.pragma('user_version', { simple: true }) < 4 && tableExists('items')) {
  addColumn('items', 'location', 'TEXT');
  addColumn('items', 'staff_notes', 'TEXT');
}

// v5: rich-text item info and manual link.
if (db.pragma('user_version', { simple: true }) < 5 && tableExists('items')) {
  addColumn('items', 'info_html', 'TEXT');
  addColumn('items', 'manual_url', 'TEXT');
}

// v7: 'lost' status for items and units, plus model / serial number / checkout notes.
// SQLite can't alter a CHECK constraint, so items and item_units are rebuilt with the
// new status list (copying their existing definitions, so all columns are kept).
if (db.pragma('user_version', { simple: true }) < 7 && tableExists('items')) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(DB_PATH), `backup-before-v7-${stamp}.sqlite3`);
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  console.log(`Migrating database to v7 (backup saved to ${backup})`);

  const rebuildWithLost = (table) => {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).sql;
    if (sql.includes("'lost'")) return;
    const newSql = sql
      .replace(/^CREATE TABLE "?\w+"?/, `CREATE TABLE ${table}_v7`)
      .replace("'maintenance', 'retired')", "'maintenance', 'retired', 'lost')");
    if (!newSql.includes("'lost'")) throw new Error(`v7 migration: couldn't find the status list in ${table}`);
    const seq = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table);
    db.exec(newSql);
    db.exec(`INSERT INTO ${table}_v7 SELECT * FROM ${table}`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${table}_v7 RENAME TO ${table}`);
    if (seq) db.prepare('UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = ?').run(seq.seq, table);
  };

  // Foreign keys must be off while tables that others reference are swapped out
  // (and this pragma can't change inside a transaction).
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      rebuildWithLost('items');
      rebuildWithLost('item_units');
      addColumn('items', 'model', 'TEXT');
      addColumn('items', 'serial_number', 'TEXT');
      addColumn('items', 'checkout_notes', 'TEXT');
      addColumn('item_units', 'serial_number', 'TEXT');
      const problems = db.pragma('foreign_key_check');
      if (problems.length) throw new Error(`v7 migration: foreign key problems ${JSON.stringify(problems)}`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

// v8: admin-controlled category order. Existing categories keep their current
// (alphabetical) order until an admin drags them around.
if (db.pragma('user_version', { simple: true }) < 8 && tableExists('categories')) {
  if (!hasColumn('categories', 'sort_order')) {
    addColumn('categories', 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE categories SET sort_order = (SELECT COUNT(*) FROM categories c2 WHERE c2.name < categories.name)');
  }
}

// v10: staff-only note explaining why a single-copy item is in maintenance / lost / retired.
if (db.pragma('user_version', { simple: true }) < 10 && tableExists('items')) {
  addColumn('items', 'status_note', 'TEXT');
}

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Reservation numbers start at 1001.
if (!db.prepare("SELECT 1 FROM sqlite_sequence WHERE name = 'reservations'").get()) {
  db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('reservations', 1000)").run();
}

// Default hours (Mon–Fri 7–9 PM) the first time, so reservations work out of the box.
if (db.prepare('SELECT COUNT(*) AS n FROM weekly_hours').get().n === 0) {
  const ins = db.prepare('INSERT INTO weekly_hours (weekday, open_time, close_time) VALUES (?, ?, ?)');
  const weekday = (d) => d >= 1 && d <= 5;
  for (let d = 0; d < 7; d++) ins.run(d, weekday(d) ? '19:00' : null, weekday(d) ? '21:00' : null);
}

// Staff-only Office category.
if (!db.prepare("SELECT 1 FROM categories WHERE name = 'Office'").get()) {
  db.prepare(
    `INSERT INTO categories (name, description, staff_only, sort_order)
     VALUES ('Office', 'Office supplies and equipment (staff only)', 1, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories))`
  ).run();
}

db.pragma(`user_version = ${SCHEMA_VERSION}`);

module.exports = db;
