-- PCM Equipment Checkout schema (version 6). Applied on every boot; all statements
-- are idempotent. Changes to existing tables go in db/db.js migrations.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'worker', 'user')) DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  activated_at TEXT,                 -- NULL until the user sets a password via their activation link
  time_format TEXT NOT NULL DEFAULT '12' CHECK (time_format IN ('12', '24')),
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  staff_only INTEGER NOT NULL DEFAULT 0,  -- only visible to workers/admins (e.g. Office)
  sort_order INTEGER NOT NULL DEFAULT 0   -- display order (admins drag to reorder)
);

-- Editable site pages (currently just 'policies'); body_html is cleaned by lib/richtext.
CREATE TABLE IF NOT EXISTS pages (
  slug TEXT PRIMARY KEY,
  body_html TEXT,
  updated_at TEXT,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  asset_tag TEXT UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  description TEXT,
  image_url TEXT,
  -- Only 'available' / 'maintenance' / 'retired' / 'lost' are set now; whether it's out is derived.
  status TEXT NOT NULL CHECK (status IN ('available', 'checked_out', 'reserved', 'maintenance', 'retired', 'lost')) DEFAULT 'available',
  requires_authorization INTEGER NOT NULL DEFAULT 0,  -- only listed users may borrow
  needs_approval INTEGER NOT NULL DEFAULT 0,          -- reservations containing it start as pending
  -- unique = one asset (asset_tag on the item; hidden in the app for now); units = several identical, individually
  -- tagged assets in item_units; bulk = fungible, counted by quantity only.
  kind TEXT NOT NULL CHECK (kind IN ('unique', 'units', 'bulk')) DEFAULT 'unique',
  quantity INTEGER NOT NULL DEFAULT 1,  -- for 'units', kept in sync with in-service units
  location TEXT,                        -- e.g. "Room 307"
  staff_notes TEXT,                     -- internal notes, not shown to users
  info_html TEXT,                       -- "More information": sanitized rich text (lib/richtext.js)
  manual_url TEXT,                      -- link to a hosted PDF manual
  model TEXT,                           -- make/model, shown to borrowers
  serial_number TEXT,                   -- 'unique' items only; units have their own
  checkout_notes TEXT,                  -- one per line, told to the borrower at checkout
  status_note TEXT,                     -- staff-only reason when a single-copy item isn't in service
  loan_period_hours INTEGER NOT NULL DEFAULT 48,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS item_authorizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(item_id, user_id)
);

-- Individually tracked assets of a 'units' item (Mic Stand #1, #2, ...).
CREATE TABLE IF NOT EXISTS item_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  label TEXT NOT NULL,                 -- "#1"
  asset_tag TEXT UNIQUE,               -- not shown in the app for now (no asset-tag system yet)
  serial_number TEXT,
  status TEXT NOT NULL CHECK (status IN ('available', 'maintenance', 'retired', 'lost')) DEFAULT 'available',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(item_id, label)
);

-- What should come back with an item (checked at pickup and return).
CREATE TABLE IF NOT EXISTS item_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- A reservation is a "cart": one borrower, one pickup/return window, many lines.
-- IDs are sequential starting at 1001 and are what users see (#1001, /reservations/1001).
-- Times are local "YYYY-MM-DD HH:MM" strings.
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pickup_time TEXT NOT NULL,
  return_time TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'denied', 'cancelled', 'checked_out', 'returned')),
  notes TEXT,
  staff_notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT,
  picked_up_at TEXT,
  checked_out_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  completed_at TEXT,
  late_notified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reservation_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  returned_at TEXT,
  returned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  condition_in TEXT,
  UNIQUE(reservation_id, item_id)
);

-- Which specific units were handed out for a line (assigned at checkout).
CREATE TABLE IF NOT EXISTS reservation_line_units (
  line_id INTEGER NOT NULL REFERENCES reservation_lines(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES item_units(id),
  PRIMARY KEY (line_id, unit_id)
);

-- Staff inventory checks ("Inventory mode"). One in-progress session at a time,
-- shared by everyone doing the check.
CREATE TABLE IF NOT EXISTS inventory_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'abandoned')) DEFAULT 'in_progress',
  started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL,
  completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  completed_at TEXT,
  summary_json TEXT,     -- counts captured when the report is generated
  report_path TEXT       -- CSV written on completion
);

-- One row per physical thing checked: an item, or a unit of a 'units' item (unit_id 0 = whole item).
CREATE TABLE IF NOT EXISTS inventory_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES inventory_sessions(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('present', 'issue')),
  issue_type TEXT CHECK (issue_type IN ('missing', 'damaged', 'missing_components', 'other')),
  missing_components TEXT,   -- JSON array of component names
  note TEXT,
  counted INTEGER,           -- counted items: how many were found
  checked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  checked_at TEXT NOT NULL,
  UNIQUE (session_id, item_id, unit_id)
);

-- Weekly opening pattern; NULL times = closed that weekday (0 = Sunday).
CREATE TABLE IF NOT EXISTS weekly_hours (
  weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  open_time TEXT,
  close_time TEXT
);

-- Date-range overrides: closures or special hours. Inclusive of both dates.
CREATE TABLE IF NOT EXISTS hours_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 1,
  open_time TEXT,
  close_time TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT,
  body_html TEXT,
  status TEXT NOT NULL,   -- queued | sent | logged (no SMTP configured) | failed
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_res_status ON reservations(status, pickup_time);
CREATE INDEX IF NOT EXISTS idx_res_user ON reservations(user_id);
CREATE INDEX IF NOT EXISTS idx_lines_item ON reservation_lines(item_id);
CREATE INDEX IF NOT EXISTS idx_lines_res ON reservation_lines(reservation_id);
CREATE INDEX IF NOT EXISTS idx_units_item ON item_units(item_id);
CREATE INDEX IF NOT EXISTS idx_components_item ON item_components(item_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_line_units_unit ON reservation_line_units(unit_id);
