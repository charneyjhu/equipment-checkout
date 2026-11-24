# PCM Equipment Checkout: A Tour

*Prepared November 23, 2026*

PCM Equipment Checkout is a web app for lending studio equipment. Students reserve gear online, staff hand it out and check it back in at the desk, and staff run a weekly inventory check from their phones. It already contains PCM's real inventory: **79 items, including 88 individually numbered units** (Mic Stand #1–#10, H4n Pro Recorder #1–#11, and so on), across 13 categories and four rooms. Each item has its component checklist ("what's included").

There are three kinds of account:

| Role | Can do |
|---|---|
| **User** (students, faculty) | Browse equipment, reserve it, change pickup time or cancel |
| **Worker** (desk staff) | Everything users can, plus approve reservations, check items out and in, run inventory |
| **Admin** | Everything workers can, plus manage items, users, categories, and open hours |

> **About this tour:** the screenshots come from a demo copy of the system, not the live data. The people in them (Alex Kim and Priya Shah as students, Sam Rivera as desk staff) are made up, and the demo copy cannot send email. Product photos for five items come from the manufacturers' websites.

---

## 1. Finding equipment

There's no public sign-up. An admin creates each account, and the person gets an email with a link to choose their password.

![Login page](images/01-login.jpg)

The equipment page shows everything a student is allowed to borrow, grouped by category, with a photo, the room it lives in, and how many are available. Staff-only equipment (the **Office** category) never appears for students.

![Browsing all equipment](images/02-browse.jpg)

Identical items such as microphones and stands show as a single listing with a count, like "2 of 2 available". Students pick a quantity, and staff decide which numbered units to hand over.

![Microphones category](images/03-browse-microphones.jpg)

Each item has an information page with a photo, a link to the manual (PDF), setup tips written by staff, and **What's included**, the list of parts to check at pickup and return.

![Item page for the Zoom H4n Pro](images/04-item-detail.jpg)

<div class="side">
<img src="images/30-phone-browse.jpg" alt="Browsing on a phone" width="260">
<p><strong>On a phone</strong>, the same pages adapt to the small screen: two items per row, and the menu scrolls sideways. Students can reserve from anywhere, and staff use the same site on their phones for inventory checks (section 5).</p>
</div>

## 2. Making a reservation

A reservation works like a shopping cart. Alex adds a recorder, two mic stands, two SM58 microphones, and two XLR cables, then picks **one pickup time for everything**.

- Pickup and return times can only be chosen **on the quarter hour, during open hours** (currently Mon–Fri, 7–9 PM).
- The page shows **exactly when everything is due back**. Here the 48-hour loan would end during the Thanksgiving closure, so the system makes it **due when the center next opens: Monday, Nov 30 at 7:00 PM**.
- The app keeps **15 minutes between one reservation's return and the next pickup** of the same item, so staff have time to check it in.

![Cart with pickup time and due date](images/05-cart.jpg)

Placing the reservation gives it a number (**#1001**). Its page is where the student can change the pickup time or cancel.

![Confirmed reservation #1001](images/06-reservation-confirmed.jpg)

The student immediately gets a confirmation email with a link back to the reservation:

![Confirmation email](images/16-email-confirmation.jpg)

Anyone can look at the open-hours calendar. Admins set the weekly schedule and add closures such as holidays.

![Open-hours calendar](images/07-hours.jpg)

### Items that need approval

Most reservations are confirmed automatically. Items marked **Needs approval** (here, the Yamaha DM3 mixer) send the reservation to staff for review first, and the student is emailed when it's approved or denied.

![A reservation waiting for approval](images/08-pending-approval.jpg)

## 3. The checkout desk (staff)

The **Desk** page shows staff what needs attention today: what's out (with overdue items highlighted), what's being picked up today, and what's waiting for approval. Priya's mixer request can be approved right here.

![Checkout desk](images/09-desk.jpg)

When Alex arrives, the staff member opens #1001 and:

1. **Picks which numbered units go out** (e.g. Mic Stand #1 and #2). The first free units are already selected, and units in for repair aren't offered.
2. **Ticks off each item's components** and confirms everything is present. Checkout won't go through without that confirmation.

![Checking out reservation #1001](images/10-checkout.jpg)

![Checked out, with the due time shown](images/11-checked-out.jpg)

![The desk after both reservations went out](images/12-desk-after.jpg)

## 4. Returns

At return, staff check the components again and check items in, either all at once or a few at a time if something comes back late. The student gets an email listing what was received.

![Checking items back in](images/13-return.jpg)

![Reservation returned](images/14-returned.jpg)

The system emails the borrower automatically when:

- an account is created (link to set a password)
- a reservation is made, changed, approved, denied, or cancelled
- items are returned
- items are **more than 15 minutes overdue**

Admins can see every email that was sent in the **Email Log**:

![Email log](images/15-email-log.jpg)

## 5. Weekly inventory check (staff, on a phone)

Staff open **Inventory** on a phone and walk each room. Every item and every numbered unit has its own row. Staff tap the row when they see the item, and room tabs show how many are left in each room. Several staff can work on the same check at once, and each person's check-offs appear for the others within seconds.

<p class="phones">
<img src="images/18-inv-list.jpg" alt="Inventory checklist" width="260">
<img src="images/17-inv-issue-dialog.jpg" alt="Reporting a missing component" width="260">
<img src="images/20-inv-room314.jpg" alt="Checked-out items greyed out" width="260">
</p>

- **⚠** reports a problem: *Missing*, *Damaged*, *Missing components* (staff tick which ones), or *Other*, with notes. Above, the clip for SM57 #2 is missing.
- Equipment that's **checked out is greyed out** and shows who has it and when it's due (Priya's mixer, right).
- **Counted items** like cables get a box for the number on the shelf, and the app flags it if any are short.

**Finish** produces a report: totals, every problem with its notes, what was checked out, and anything nobody checked. It's saved as a **spreadsheet (CSV)** on the server. The save location can be a Teams folder that syncs to the computer running the app, which would put each week's report straight into the shared Teams channel.

![Inventory report](images/21-inv-report.jpg)

![Past inventory reports](images/22-inv-overview.jpg)

## 6. Managing the inventory (admins)

Admins edit each item's details: type, location, description, a **rich-text "More information" section**, the **manual link**, staff-only notes, loan period, and whether it needs approval or special authorization to borrow.

![Editing an item](images/23-item-edit.jpg)

On the item page, admins upload a photo, edit the component checklist, and manage individual units. Each unit can have its own asset tag, be marked **in maintenance** (here, Mic Stand #7 is out for repair, so students see 9 available instead of 10), or be retired. Staff can see who has each unit right now.

![Units and components for Mic Stands](images/24-units-components.jpg)

![Managing users](images/25-users.jpg)

![Setting open hours and closures](images/26-hours-admin.jpg)

Each person can choose a **12- or 24-hour clock** (also used in their emails) and **light or dark mode**:

![Personal settings](images/27-settings.jpg)

![Dark mode with 24-hour times](images/28-dark-desk.jpg)

## 7. Where things stand

**Built and working**
- Reservations with carts, approvals, open hours, holiday closures, and due-date rules
- Checkout and return at the desk, with numbered units and component checklists
- Weekly inventory mode with CSV reports
- Automatic email notifications (sending turns on once SMTP2GO is set up, see below)
- PCM's real inventory and component lists loaded

**Next steps**
1. **Email delivery:** set up an SMTP2GO account (JHU doesn't allow service accounts) and verify the sending address. Until then, emails are recorded in the Email Log but not sent.
2. **Hosting:** the app currently runs on a staff computer. For real use it should move to an always-on server with HTTPS.
3. **Teams reports:** point the report folder at a Teams folder synced through OneDrive.
4. **Photos and manuals:** add them for the rest of the inventory, and set real counts for cables and stands.
5. **Accounts:** create worker and student accounts. Each person gets an activation email.
