require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

const adminEmail = process.env.ADMIN_EMAIL || 'admin@example.edu';
const adminPassword = process.env.ADMIN_PASSWORD || 'change_me_immediately';
const adminName = process.env.ADMIN_NAME || 'Department Admin';

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);

if (existing) {
  console.log(`Admin account already exists for ${adminEmail} — skipping user creation.`);
} else {
  const hash = bcrypt.hashSync(adminPassword, 12);
  db.prepare(
    'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
  ).run(adminName, adminEmail, hash, 'admin');
  console.log(`Created admin account: ${adminEmail}`);
}

// A few starter categories, only if the table is empty.
const categoryCount = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
if (categoryCount === 0) {
  const insertCategory = db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)');
  const cameras = insertCategory.run('Cameras & Video', 'Cameras, lenses, tripods, video accessories');
  const audio = insertCategory.run('Audio', 'Recorders, mics, interfaces, cables');
  const fab = insertCategory.run('Fabrication', 'Laser-cuttable stock, tools, 3D printing supplies');

  const insertItem = db.prepare(`
    INSERT INTO items (name, asset_tag, category_id, description, status, requires_authorization, loan_period_hours)
    VALUES (?, ?, ?, ?, 'available', ?, ?)
  `);
  insertItem.run('Sony A7 IV Body', 'CAM-001', cameras.lastInsertRowid, 'Mirrorless camera body, includes battery + charger', 1, 72);
  insertItem.run('Zoom H6 Recorder', 'AUD-001', audio.lastInsertRowid, '6-track portable field recorder', 0, 48);
  insertItem.run('Manfrotto Tripod', 'CAM-010', cameras.lastInsertRowid, 'Fluid head video tripod', 0, 72);
  insertItem.run('Shure SM7B Mic', 'AUD-010', audio.lastInsertRowid, 'Dynamic broadcast microphone', 0, 48);
  insertItem.run('Glowforge Laser Access Kit', 'FAB-001', fab.lastInsertRowid, 'Supervised laser cutter access badge + safety kit', 1, 24);

  console.log('Seeded starter categories and sample items.');
} else {
  console.log('Categories already exist — skipping sample item seeding.');
}

console.log('Seed complete.');
