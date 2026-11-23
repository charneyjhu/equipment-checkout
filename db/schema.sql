-- Equipment checkout system schema

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'worker', 'user')) DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  asset_tag TEXT UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  description TEXT,
  image_url TEXT,
  -- status is derived in normal operation but stored for fast lookups / manual overrides
  status TEXT NOT NULL CHECK (status IN ('available', 'checked_out', 'reserved', 'maintenance', 'retired')) DEFAULT 'available',
  requires_authorization INTEGER NOT NULL DEFAULT 0,
  loan_period_hours INTEGER NOT NULL DEFAULT 72,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Grants a specific user permission to reserve/check out a restricted item.
CREATE TABLE IF NOT EXISTS item_authorizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(item_id, user_id)
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'cancelled', 'fulfilled', 'expired')) DEFAULT 'pending',
  notes TEXT,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS checkouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
  checked_out_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  checkout_time TEXT NOT NULL DEFAULT (datetime('now')),
  due_time TEXT NOT NULL,
  return_time TEXT,
  checked_in_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  condition_out TEXT,
  condition_in TEXT,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_reservations_item ON reservations(item_id, status);
CREATE INDEX IF NOT EXISTS idx_checkouts_item ON checkouts(item_id, return_time);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
