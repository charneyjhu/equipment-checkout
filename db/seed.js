require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

const adminEmail = (process.env.ADMIN_EMAIL || 'admin@example.edu').toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || 'change_me_immediately';
const adminName = process.env.ADMIN_NAME || 'Department Admin';

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);

if (existing) {
  console.log(`Admin account already exists for ${adminEmail}, skipping user creation.`);
} else {
  const hash = bcrypt.hashSync(adminPassword, 12);
  db.prepare(
    "INSERT INTO users (name, email, password_hash, role, activated_at) VALUES (?, ?, ?, 'admin', datetime('now'))"
  ).run(adminName, adminEmail, hash);
  console.log(`Created admin account: ${adminEmail}`);
}

// A few starter categories and items, only if there are no items yet.
const itemCount = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
if (itemCount === 0) {
  const category = (name, description) => {
    const row = db.prepare('SELECT id FROM categories WHERE name = ?').get(name);
    if (row) return row.id;
    return db
      .prepare(
        'INSERT INTO categories (name, description, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories))'
      )
      .run(name, description).lastInsertRowid;
  };
  const cameras = category('Cameras & Video', 'Cameras, lenses, tripods, video accessories');
  const audio = category('Audio', 'Recorders, mics, interfaces, cables');
  const cables = category('Cables & Adapters', 'Cables and adapters by the count');
  const office = category('Office', 'Office supplies and equipment (staff only)');

  const insertItem = db.prepare(`
    INSERT INTO items (name, asset_tag, category_id, description, requires_authorization, needs_approval, kind, quantity, loan_period_hours)
    VALUES (@name, @tag, @cat, @desc, @auth, @approval, @kind, @qty, 48)
  `);
  const item = (o) => insertItem.run({ tag: null, desc: null, auth: 0, approval: 0, kind: 'unique', qty: 1, ...o });
  item({ name: 'Sony A7 IV Body', tag: 'CAM-001', cat: cameras, desc: 'Mirrorless camera body, includes battery + charger', auth: 1, approval: 1 });
  item({ name: 'Zoom H6 Recorder', tag: 'AUD-001', cat: audio, desc: '6-track portable field recorder' });
  item({ name: 'Manfrotto Tripod', tag: 'CAM-010', cat: cameras, desc: 'Fluid head video tripod' });
  item({ name: 'Shure SM7B Mic', tag: 'AUD-010', cat: audio, desc: 'Dynamic broadcast microphone' });
  item({ name: 'XLR Cable, Long (25 ft)', cat: cables, kind: 'bulk', qty: 20 });
  item({ name: 'XLR Cable, Short (10 ft)', cat: cables, kind: 'bulk', qty: 30 });
  item({ name: 'Label Maker', cat: office, desc: 'Brother P-touch' });

  console.log('Seeded starter categories and sample items.');
} else {
  console.log('Items already exist, skipping sample item seeding.');
}

console.log('Seed complete.');
