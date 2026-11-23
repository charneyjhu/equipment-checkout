# PCM Equipment Checkout

Circulating-equipment checkout app (LibCal/connect2-style) for Peabody (PCM) studio
inventory. Originally built in a claude.ai chat, continued in Claude Code.
README.md has the full feature/concept/deploy docs.

## Stack
- Node (no build step), Express 4, EJS views + express-ejs-layouts (`views/layout.ejs`)
- SQLite via better-sqlite3 (`db/checkout.sqlite3`); sessions in `db/sessions.sqlite3`
- bcryptjs passwords; method-override (`_method`) for PUT/DELETE; nodemailer for SMTP

## Commands
- `npm install` / `npm run seed` / `npm start` → http://localhost:3000
- No test suite yet. Smoke-test against a copy of the DB: `DB_PATH=/tmp/x.sqlite3 PORT=3100 node server.js`

## Structure
- `server.js`: setup, flash/cart-count locals, route mounting, starts `lib/jobs.js`
- `db/schema.sql`: full schema (idempotent). `db/db.js`: migrations keyed on `PRAGMA user_version`
  (currently 2), applies schema, seeds defaults. Changes to existing tables need a migration
  in db.js, not just a schema.sql edit.
- `lib/`: `time` (local time strings), `hours` (open/closed logic, latestReturn),
  `availability` (quantity-based booking math), `rules` (time validation),
  `reservations` (load/list), `emails` (templates), `mailer`, `notify`, `tokens`, `jobs`
- `routes/`: auth (login, activation, change password), items, cart, reservations, desk, hours, admin
- `middleware/auth.js`: `loadUser`, `requireAuth`, `requireRole`, `isStaff`, `flash`

## Domain rules
- Roles: admin > worker ("staff") > user. Staff bypass hours/loan limits and their reservations auto-confirm.
- Reservation = cart (many `reservation_lines`), IDs from 1001. Statuses:
  pending → confirmed → checked_out → returned, or denied/cancelled.
- Items: `kind` unique (qty 1) or bulk (fungible, `quantity` N). Availability = quantity − units held
  by overlapping pending/confirmed/checked_out lines (overdue checkouts hold until returned).
- `needs_approval` item → reservation starts pending. `requires_authorization` → only users in
  `item_authorizations`. `categories.staff_only` → hidden from users.
- Pickup/return must be within open hours; latest return = pickup + min loan hours, extended to the
  close of the next open session if that lands while closed.
- Times are stored as local "YYYY-MM-DD HH:MM" strings (TZ default America/New_York). Don't use
  SQLite `datetime('now')` for comparisons; use `time.now()`.
- Emails always go to `email_log`; actually sent only when `SMTP_HOST` is set. Provider is SMTP2GO
  (JHU doesn't allow service accounts).
- Usual hours: Mon–Fri 7–9 PM (the seeded default). Hours/closures live in the DB, not in git.

## Gotchas
- Form fields like `qty[6]` get parsed by qs into arrays. Use flat names (`qty_6`).
- `.env` holds secrets (gitignored); `.env.example` is the template.
- Folder lives in Dropbox. The SQLite files sync too, so don't run two copies at once.
