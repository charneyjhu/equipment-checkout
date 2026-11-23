# Equipment Checkout System

Circulating-equipment checkout app (LibCal/connect2-style) for Peabody studio inventory.
Originally built in a claude.ai chat and moved here to continue in Claude Code. See
README.md for full feature/flow/deploy docs.

## Stack
- Node (no build step), Express 4, EJS views + express-ejs-layouts (`views/layout.ejs`)
- SQLite via better-sqlite3 (`db/checkout.sqlite3`); sessions in `db/sessions.sqlite3` (connect-sqlite3)
- bcryptjs passwords; method-override (`_method`) for PUT/DELETE from forms

## Commands
- `npm install` / `npm run seed` (creates admin from `.env` + sample data) / `npm start` → http://localhost:3000
- No tests or linter yet.

## Structure
- `server.js` — app setup, session, route mounting
- `db/db.js` applies `db/schema.sql` on every boot (CREATE IF NOT EXISTS) — schema changes to
  existing tables need a manual migration, not just an edit to schema.sql
- `middleware/auth.js` — `loadUser`, `requireAuth`, `requireRole(...roles)`
- `routes/*.js` export `(db) => router`; `admin.js` is admin-only, mounted at `/admin`
- `views/{items,reservations,worker,admin}/`, styles in `public/css/style.css`

## Domain rules
- Roles: `admin` > `worker` (desk, reservation queue, history) > `user` (browse, reserve)
- Items with "requires authorization" are only reservable/checkout-able by users listed in
  `item_authorizations`
- Live item status is derived: open `checkouts` row (no `return_time`) = checked out,
  else stored `status` (available / maintenance / retired)
- Overlapping reservations for the same item are rejected
- No self-registration; admins create accounts

## Notes
- `.env` holds secrets (gitignored); `.env.example` is the template
- Folder lives in Dropbox — the SQLite DB files sync too; avoid running two copies at once
