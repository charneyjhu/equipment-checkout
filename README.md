# PCM Equipment Checkout

A circulating-equipment checkout app in the spirit of LibCal/connect2. Borrowers
fill a cart and reserve a pickup/return window; staff hand items over and check
them back in at the desk. Three permission levels, open-hours scheduling, and
email notifications.

## Roles

- **admin**: manages users, categories, items, per-item authorization lists, and
  checkout center hours; everything workers can do.
- **worker**: runs the checkout desk (check out / check in), approves or denies
  reservations, makes reservations on someone's behalf.
- **user**: browses equipment, builds a cart, and reserves items they're allowed
  to borrow.

There's no public self-registration. An admin adds people from **Users**, and
they get an activation email with a link to choose their password.

## Concepts

- **Reservations** hold any number of items with one pickup and one return time.
  They're numbered sequentially from **#1001**, and `/reservations/1001` is the
  reservation's page (borrowers can change times or cancel there).
- **Item types**:
  - **Single item**: one asset with its own serial number (e.g. Yamaha DM3 mixer).
  - **Numbered units**: several identical assets tracked individually (Mic Stand
    #1–#10). Borrowers see "X of N available" and pick a quantity. Staff choose
    which specific units go out at checkout, and can record each unit's serial
    number, mark it for maintenance or lost (it stops counting as available), or retire it.
  - **Counted item**: interchangeable and untracked (e.g. XLR cables). Borrowers
    see a quantity only, with no info page.
- Each item has a **model** (shown to everyone), a **location** (e.g. Room 307), **staff notes** (hidden from
  borrowers), **More information** (rich text edited by admins, shown on the item
  page; HTML is sanitized on save), a **manual link** (URL of a hosted PDF), an optional **photo** (admins upload on the item page; files live in
  `public/uploads/items/`, not in git), and a **components checklist** ("what's
  included"). Everyone sees the checklist on the item and reservation pages, staff tick
  it off at pickup/return, and checkout asks staff to confirm everything is present.
  **Checkout notes** (one per line, e.g. "Does not come with IEC power cable") show under
  the checklist but aren't ticked off; checkout asks staff to confirm they told the borrower.
- **Statuses**: admins can mark an item or unit *maintenance*, *lost*, or *retired*. All
  three take it out of circulation. Lost and retired items are hidden from borrowers and
  left out of inventory checks; staff still see lost items with a badge.
- **Asset tags** are still in the database but hidden everywhere in the app until there's
  an asset-tag system. Serial numbers are shown to staff only.
- **Needs approval** (per item): a reservation containing such an item starts as
  *pending* until staff approve it. Everything else is confirmed automatically.
  Reservations staff make are always confirmed.
- **Requires authorization** (per item): only users an admin lists on the item
  page can borrow it.
- **Staff-only categories** (e.g. Office) are hidden from regular users.
- **Hours**: a weekly schedule plus date-range closures / special hours (Hours
  page). Pickup and return times must fall within open hours, on the quarter
  hour. The loan period (per item, default 48 h; a cart uses the shortest one in
  it) sets the due time. If that lands while the center is closed, items are due
  when it next **opens**. The due time is shown live while picking a pickup time.
  Staff can override hours and loan limits.
- **Turnaround buffer**: the same unit can't be picked up within 15 minutes of
  its previous reservation's return time.
- **User preferences** (Settings, via your name in the top bar): 12/24-hour time
  (also used in that user's emails) and light/dark/system appearance.
  Default hours on a new install are Mon–Fri 7–9 PM.

Reservation statuses: `pending` → `confirmed` → `checked_out` → `returned`
(or `denied` / `cancelled`). Items can be checked in individually; the
reservation completes when everything is back.

## Inventory mode (staff)

**Inventory** in the staff menu runs the weekly check. One check is open at a time
and everyone on staff can work on it together (changes sync every few seconds).

- A row per physical thing: each single item, each numbered unit, and one row per
  counted item (enter how many are on the shelf). Grouped by room, then category, with
  room tabs, search, and "hide done". Works on phones.
- Tap a row = present (tap again to undo). **⚠** = report Missing / Damaged / Missing
  components (tick which) / Other, with notes.
- Checked-out items are greyed out with borrower, reservation, and due time.
- **Finish & generate report** freezes the results into a report page and a CSV: a summary
  block, then every row with status, counts, notes, borrower/due, who checked it and when.
  CSVs are saved to `reports/inventory/` (gitignored), or to `INVENTORY_REPORT_DIR`. Point that
  at a Teams/SharePoint folder synced by OneDrive and reports land in Teams automatically.
  Past reports stay downloadable from the Inventory page. Admins can discard an open check.

## Emails

Sent to the borrower when:
- an account is created (activation link to set a password; admins can resend it,
  or send a password-reset link, from Users)
- a reservation is made, changed, approved, denied, or cancelled (with a link to
  the reservation page)
- items are returned
- a checkout is more than 15 minutes overdue (one notice)

Every email is recorded in **Admin → Email Log**. Until `SMTP_*` settings are in
`.env`, emails are only recorded there, not sent, which is useful for testing.
Delivery is via SMTP2GO (JHU doesn't allow service accounts); see `.env.example`.

## Setup

```bash
npm install
cp .env.example .env
# edit .env: set SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, APP_URL, and SMTP settings
npm run seed    # creates the admin account + sample categories/items
npm start
```

The app runs at `http://localhost:3000` (or `$PORT`).

## Data

SQLite via `better-sqlite3`, file at `db/checkout.sqlite3`. `db/schema.sql` has
the full schema. `db/db.js` applies it on boot and runs migrations (tracked with
`PRAGMA user_version`, with a backup saved to `db/backup-*.sqlite3` before each
migration). Times are stored as local `YYYY-MM-DD HH:MM` strings in `TZ`
(default America/New_York).

## Deploying on a server you control

This is a small Node app with no build step:

1. Copy the project to the server, `npm install --omit=dev`, set up `.env` with a
   real `SESSION_SECRET`, `SECURE_COOKIES=true`, the public `APP_URL`, and SMTP settings.
2. Put it behind nginx (or similar) terminating HTTPS, proxying to `127.0.0.1:3000`.
3. Run it as a systemd service so it restarts on crash/reboot:

   ```ini
   # /etc/systemd/system/equipment-checkout.service
   [Unit]
   Description=PCM Equipment Checkout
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

4. Back up `db/checkout.sqlite3` regularly.

Run exactly **one** instance: the overdue-email check runs inside the web process.

## Known limitations / next steps

- Items can't be added to or removed from an existing reservation yet (cancel and
  rebook, or staff can check in partial returns).
- Confirmed reservations that are never picked up stay on the desk list. There's
  no automatic no-show expiry.
- No self-service "forgot password". Admins send reset links from Users.
- No barcode scanning at the desk yet.
