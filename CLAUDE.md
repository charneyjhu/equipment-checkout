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
  (currently 10; v7 rebuilt `items`/`item_units` to add 'lost' to their status CHECKs; v8 added `categories.sort_order`, set by drag-and-drop in Admin > Categories and used by every category list: order by `sort_order, name`, and new categories take MAX+1; v9 added the `pages` table (Policies); v10 added `items.status_note`, the staff-only reason shown/edited with the single-copy status dropdown), applies schema, seeds defaults. Changes to existing tables need a migration
  in db.js, not just a schema.sql edit.
- `lib/`: `time` (local time strings), `hours` (open/closed logic, latestReturn),
  `availability` (quantity-based booking math), `rules` (time validation),
  `reservations` (load/list), `emails` (templates), `mailer`, `notify`, `tokens`, `jobs`
- `routes/`: auth (login, activation, change password), items, cart, reservations, desk, hours, pages (admin-editable Policies page), inventory, admin
- Inventory mode: `lib/inventory.js` (rows/resolve/summarize/CSV), `routes/inventory.js`, `views/inventory/`,
  `public/js/inventory.js` (tap/issue dialog/polling; use `form.elements.x`, not `form.x`). Checks are keyed
  (session, item, unit_id) with unit_id 0 = whole item. On finish the resolved rows are frozen into
  `inventory_sessions.summary_json`; the CSV goes to `INVENTORY_REPORT_DIR` (default `reports/inventory/`).
- `middleware/auth.js`: `loadUser`, `requireAuth`, `requireRole`, `isStaff`, `flash`
- "View as patron" (staff): `session.viewAsPatron` makes `loadUser` set `req.user` to a copy with
  role 'user'; `req.realUser` is the real account. Role checks should keep using `req.user` so the
  preview is faithful. Staff and patron views keep separate carts (`session.staffCart`/`patronCart`).

## Domain rules
- Roles: admin > worker ("staff") > user. Staff bypass hours/loan limits and their reservations auto-confirm.
- Reservation = cart (many `reservation_lines`), IDs from 1001. Statuses:
  pending → confirmed → checked_out → returned, or denied/cancelled.
- Items: `kind` unique (qty 1), units (identical assets in `item_units`; `items.quantity` = units in
  service, kept in sync by `lib/units.syncQuantity` — call it after any unit change), or bulk
  (fungible, `quantity` N). Units are assigned at checkout via `reservation_line_units`.
  Statuses: `lib/units.STATUSES` (available/maintenance/lost/retired); use `units.isBlocked(status)`
  rather than listing them. Lost + retired are hidden from users and skipped by inventory.
  `asset_tag` columns are kept but HIDDEN in the UI (no asset-tag system yet; don't re-add it
  unless asked). Use `serial_number` (on the item for unique, per unit for units; staff-only)
  and `model` (shown to all). `items.checkout_notes` = one note per line (`units.noteLines`),
  shown under the components list and confirmed at checkout.
  `item_components` = per-item checklist (bulk-loaded 2026-11-23 from the spreadsheet's
  "kit components" tab). `items.info_html` is rich text from the Trix editor (served from
  node_modules at /vendor/trix); ALWAYS pass it through `lib/richtext.clean` before saving, since
  it's rendered unescaped. `items.manual_url` must go through `richtext.cleanUrl` (http/https only). Photos are resized by sharp on upload (fit 1920x1080, ≤3 MB; JPEG, or WebP if transparent) into `public/uploads/items/` (gitignored), path in
  `items.image_url`.
- Inventory was imported 2026-11-23 from `inventory-for-upload.xlsx` (rows 1–131; local only).
- Items: Availability = quantity − units held
  by overlapping pending/confirmed/checked_out lines (overdue checkouts hold until returned).
- `needs_approval` item → reservation starts pending. `requires_authorization` → only users in
  `item_authorizations`. `categories.staff_only` → hidden from users.
- Pickup/return must be within open hours and on quarter hours; due = pickup + min loan hours, or
  the next session's OPENING time if that lands while closed. `public/js/picker.js` mirrors
  `lib/hours.js` latestReturn for the live preview, so keep the two in sync.
- 15-minute turnaround buffer between reservations of the same unit (`availability.BUFFER_MINUTES`).
- Users have `time_format` ('12'/'24') and `theme` ('system'/'light'/'dark'). Views get
  per-user `fmt`/`fmtTime` from res.locals; emails use the recipient's format. All CSS colors
  are tokens in `:root` with dark overrides; don't hard-code colors.
- Times are stored as local "YYYY-MM-DD HH:MM" strings (TZ default America/New_York). Don't use
  SQLite `datetime('now')` for comparisons; use `time.now()`.
- Emails always go to `email_log`; actually sent only when `SMTP_HOST` is set. Provider is SMTP2GO
  (JHU doesn't allow service accounts).
- Usual hours: Mon–Fri 7–9 PM (the seeded default). Hours/closures live in the DB, not in git.

## Gotchas
- Form fields like `qty[6]` get parsed by qs into arrays. Use flat names (`qty_6`).
- Don't use `<input type="datetime-local">` / `type="time"`: browsers ignore `step`, so users
  can pick any minute. Use `views/partials/_dt.ejs` (date + quarter-hour select) and read it
  with `time.fromBody(body, name)`.
- `.env` holds secrets (gitignored); `.env.example` is the template.
- Folder lives in Dropbox. The SQLite files sync too, so don't run two copies at once.
