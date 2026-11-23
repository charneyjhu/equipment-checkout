# Equipment Checkout System

A small circulating-equipment checkout app in the spirit of LibCal/connect2: browse
equipment, request reservations, and let staff check items in and out — with three
permission levels.

## Roles

- **admin** — manages users, categories, items, and per-item authorization lists;
  everything workers can do.
- **worker** — runs the checkout desk (check items out/in), reviews and
  approves/denies reservation requests, views history.
- **user** — browses equipment and availability, views item details, and requests
  reservations for items they're allowed to borrow.

Some items can be marked **"requires authorization"** (e.g. cameras, laser cutter
access). Only users an admin has explicitly authorized for that item can reserve or
be checked out for it; unrestricted items are open to any logged-in user.

There's intentionally no public self-registration — an admin creates accounts from
**Admin → Users**, which keeps roles and authorizations under control.

## Setup

```bash
npm install
cp .env.example .env
# edit .env — set SESSION_SECRET, ADMIN_EMAIL, and ADMIN_PASSWORD at minimum
npm run seed    # creates the admin account + a few sample categories/items
npm start
```

The app runs at `http://localhost:3000` (or `$PORT`). Log in with the
`ADMIN_EMAIL` / `ADMIN_PASSWORD` you set in `.env`, then change that password
by adding a fresh admin user and deactivating the seeded one, or wiring up a
password-change route if you want one (not included — this is a staff-managed
system, not self-service).

## Data model

SQLite via `better-sqlite3`, file at `db/checkout.sqlite3` (created automatically).
Core tables: `users`, `categories`, `items`, `item_authorizations`, `reservations`,
`checkouts`. See `db/schema.sql` for the full schema and constraints.

An item's live status is derived, not just the stored `status` column: it's
"checked out" if there's a `checkouts` row with no `return_time` yet, otherwise it
falls back to the stored status (`available`, `maintenance`, or `retired`).

## Typical flows

- **User reserves an item**: browses `/items`, opens an item, submits a
  start/end time. This creates a `pending` reservation. Overlapping requests for
  the same item are rejected automatically.
- **Staff reviews reservations**: `/reservations/queue` lists pending requests;
  approve or deny each one.
- **Staff checks an item out**: `/desk`, pick the item and enter the borrower's
  email (optionally referencing an approved reservation's ID to mark it
  fulfilled). The due time is set automatically from the item's loan period.
- **Staff checks an item back in**: from the same desk page, one click marks the
  checkout returned and the item available again.

## Deploying on a server you control

This is a small Node app with no build step, which fits a systemd-managed
deployment behind a reverse proxy:

1. Copy the project to the server, `npm install --omit=dev`, set up `.env` with a
   real `SESSION_SECRET` and `SECURE_COOKIES=true`.
2. Put it behind nginx (or similar) terminating HTTPS, proxying to
   `127.0.0.1:3000`.
3. Run it as a systemd service so it restarts on crash/reboot, e.g.:

   ```ini
   # /etc/systemd/system/equipment-checkout.service
   [Unit]
   Description=Equipment Checkout System
   After=network.target

   [Service]
   WorkingDirectory=/opt/equipment-checkout
   ExecStart=/usr/bin/node server.js
   Restart=on-failure
   EnvironmentFile=/opt/equipment-checkout/.env
   User=www-data

   [Install]
   WantedBy=multi-user.target
   ```

   Then `sudo systemctl enable --now equipment-checkout`.
4. Back up `db/checkout.sqlite3` regularly (it's the entire database — a simple
   cron job copying it somewhere safe is enough at this scale).

## Known limitations / good next steps

- No email notifications (reservation approved/denied, due-date reminders) —
  straightforward to add with nodemailer if you want them.
- No self-service password reset; admins manage accounts directly.
- Availability is checked by simple time-range overlap per item, not a full
  calendar UI — fine at "a few dozen items," but a visual calendar would help at
  larger scale.
- No barcode/QR scanning at the desk yet; checkout currently matches by typed
  email + a dropdown of available items. A barcode reader that types into a
  focused text field would work with minimal changes (it behaves like a fast
  keyboard).
- Sessions are stored in `db/sessions.sqlite3` (persists across restarts), but
  there's no session cleanup job — SQLite handles this fine at this scale, but
  worth pruning periodically if this runs for years.
