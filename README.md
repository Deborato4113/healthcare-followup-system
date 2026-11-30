# Healthcare Follow-up System

A multi-clinic dashboard for appointments, reminders (WhatsApp / SMS / email), follow-ups, patient records,
visit notes and printable prescriptions.

- `backend/` — Express + MongoDB API and background jobs. See `backend/.env.example` for configuration.
- `frontend/` — Next.js clinic dashboard.
- `docker-compose.yml` — runs MongoDB, the API and the dashboard together (see "Running with Docker").
- API documentation: open `http://localhost:5000/api/docs` while the backend runs.

## What's in Phase 1

- **Multiple clinics** in one deployment. Every record belongs to a clinic and is only visible to that clinic's staff.
- **Clinic settings** (admin): name, address, country, timezone, currency, phone country code, working hours,
  appointment length, reminder / follow-up / no-show timing. All dates are shown and booked in the clinic's own timezone.
- **Doctor schedules and time off.** Booking is limited to working hours and free slots.
- **Slot-based booking**, **week calendar**, and **rescheduling** (the patient is notified).
- **Patient profile**: details, allergies, current medications, blood group, appointment history, visits, messages, attendance stats.
- **Visit notes** (vitals, complaint, diagnosis, notes) and a **printable prescription**. Visit notes are visible to admins and doctors only.
- **Audit log** (admin) of who viewed or changed records.

## What's in Phase 2

- **Online booking page** at `/book/<your-address>` (turn it on and pick the address under Settings). Patients choose a doctor, a free time and book without signing in; they can also join the waiting list. English and Hindi.
- **Consent and opt-out.** Online bookers must tick a consent box. Patients can reply **STOP** on WhatsApp (or use the link at the bottom of every email) to stop all messages; **START** turns them back on. Staff can also record an opt-out on the patient's record. Opted-out patients are skipped by every automatic message.
- **Two-way WhatsApp.** Patients can reply CONFIRM, CANCEL, RESCHEDULE, HELP, STOP, START, and YES / NO for a waiting-list offer, in English or Hindi.
- **Waiting list.** When an appointment is cancelled or moved, the oldest matching waiting patient is messaged and has 2 hours (configurable) to reply YES. Unanswered offers pass to the next person.
- **Repeating appointments** (for example every 30 days, 5 more times) and a **Book this follow-up** button on the visit page.
- **Patient feedback.** A rating link is sent a couple of hours after each completed visit; results appear on the Analytics page.
- **Hindi messages.** Each patient has a message language (default set in Settings). Confirmations, reminders, follow-ups, offers and feedback requests go out in it.

## What's in Phase 3

- **Billing:** a price list (Billing -> Price list), invoices with per-line quantity, discount and tax rate, and a "Bill" shortcut on completed appointments and patient profiles.
- **GST invoices:** CGST+SGST (or IGST for inter-state), numbered per financial year (`INV/26-27/00001`), with amount in words and a print layout. Set your GSTIN and invoice prefix under Settings -> Billing & invoices.
- **Payments:** record cash/UPI/card/bank/insurance payments (part payments supported). Payments are never deleted; an admin can reverse one.
- **Razorpay (UPI and cards):** each clinic enters its own keys under Settings -> Online payments. Patients pay from a public link (`/pay/<token>`), which you can email or copy from the invoice.
- **Revenue reports (admin):** billed vs collected, by doctor/method/service, outstanding ageing, tax summary, CSV export.

## Upgrading from Phase 2 to Phase 3

No migration is needed; new collections and indexes are created automatically. Run `npm install` in both folders.
Optional env vars: `SECRETS_KEY` (encrypts the Razorpay secrets; set once, never change) and `PUBLIC_PAY_LIMIT`.

### Razorpay setup

1. In Razorpay (test mode first) copy the Key ID and Key Secret into Settings -> Online payments and enable it.
2. Online payments work locally for checkout. The webhook (a safety net if the patient closes the page after paying) needs a public backend URL: add the webhook URL shown in Settings in Razorpay -> Webhooks, with events `payment.captured` and `order.paid`, and paste the webhook secret back in Settings.
3. Medical services are often GST-exempt. Confirm tax rates with your accountant; the default rate is 0.

Not included yet: credit notes and Razorpay refunds (refund in the Razorpay dashboard, then reverse the payment here).

## What's in Phase 4

- **Alerts (in-app):** an inbox with an unread badge for new online bookings, patient CONFIRM/CANCEL/STOP replies, online payments (and ones that need a refund), messages that did not arrive, and low feedback ratings. Each alert goes only to the roles it concerns.
- **Delivery tracking:** WhatsApp "delivered" and "read" receipts, and email "delivered", "bounced" and spam-complaint events, update the message log. A complaint opts the patient out. See **Messages** in the sidebar.
- **Analytics:** attendance and no-show rates, busiest days and hours (in the clinic's timezone), whether reminders reduce no-shows, bookings by source, per-doctor figures, new/returning patients, ratings and message delivery.
- **Exports (admin):** patients, appointments and the message log as CSV (every export is written to the audit log). Invoice and revenue exports are unchanged.
- **Finer roles:** `receptionist` (front desk and message log, no visit notes) and `accountant` (billing, payments, revenue reports; sees patient names and contact details only, no clinical data or appointments). `staff` keeps working exactly as before. Create accounts under Doctors.
- **Paging and search** on patients, appointments (search by patient) and invoices. The API stays backwards compatible: add `?page=` to get `{ items, total, page, pages }`.
- **Phone and install (PWA):** the layout works on a phone (menu button, single-column pages), and the app can be installed from the browser ("Add to home screen"). A friendly page shows when offline. Patient data is never stored on the device.

## Upgrading from Phase 3 to Phase 4

No migration is needed (new collections and indexes are created automatically). Run `npm install` in both folders.

- Alerts start empty; they appear from now on.
- To get email delivery/bounce tracking, in Resend -> Webhooks add `<your public backend URL>/api/webhooks/resend` with the events `email.delivered`, `email.bounced`, `email.complained`, then put its signing secret in `RESEND_WEBHOOK_SECRET`. For WhatsApp, receipts arrive on the webhook you already set up (make sure the "messages" field is subscribed).
- Webhooks need a public backend URL. On localhost, messages simply stay at "Sent".
- The installable app and offline page only work from the production build (`npm run build && npm start`), and installing needs HTTPS (localhost is allowed).
- SMS (Twilio) delivery receipts are not tracked yet.

## What's in Phase 7: the live demo

A demo mode for showing the project to someone who will not sign up (a recruiter, a friend). Switch it on **only on the server you want to show**:

```
DEMO_MODE=on          # in backend/.env (or the host's environment variables)
```

- The front page then shows **Try the live demo**, and the sign-in page offers it too. One click enters a clinic full of sample data as **Admin, Doctor, Front desk or Accounts**. No account is needed.
- The demo clinic has 14 patients, a full day on the Today screen (someone waiting, some still to come, follow-ups overdue), four weeks of visits, bills in every state, feedback, a waiting list and a message log. The Today schedule always looks alive, whatever the time of day.
- **Nothing real is ever sent.** Messages to demo patients are logged as sent but never delivered, and sample addresses end in `@demo.invalid`, which is never emailed. Real clinics on the same server are not affected.
- **Safeguards:** the demo accounts have random passwords nobody knows (the only way in is the demo button); changing passwords, two-step sign-in, adding team accounts, importing files and saving payment keys are refused inside the demo; each visitor is limited to 300 changes an hour (`DEMO_MAX_WRITES_PER_HOUR`).
- **Resets itself:** the sample data is rebuilt when someone enters a demo older than 12 hours (`DEMO_RESET_HOURS`). No scheduler is needed, so it also works on serverless hosting. The demo admin can press **Reset sample data** in the bar at the top.
- A demo site never offers "Set up a new clinic", so a stranger cannot take over a fresh database.
- Leave `DEMO_MODE` out on a real clinic's server: nothing changes there.
- API: `POST /api/demo/login` (404 unless `DEMO_MODE=on`), `POST /api/demo/reset`.

No migration: extract, replace files, `npm install` in both folders.

## What's in Phase 6.1

- **Front page:** visitors who are not signed in now see a front page at `/` (what the software does, how it works, security) with **Sign in**. "Set up a new clinic" appears there only when the server allows new clinics. Signed-in staff still get the Today screen at `/`.
- **Undo:** after **Done**, **No-show** or **Attended**, a message at the bottom of the screen offers **Undo** for 8 seconds. The server accepts an undo within 2 minutes, and refuses it once a bill exists or the appointment has changed again (`POST /api/appointments/:id/undo`).
- **Phones:** on the Today screen the Getting started list folds to one line and sits below the schedule; the four tiles show two per row.
- **Overdue follow-ups** are marked in orange with "N days overdue"; ones due today say so.
- **Theme button:** a sun / moon icon in the top bar on phones, beside the clinic name on computers, and on the sign-in and front pages.
- Sign-in pages have a "← Home" link.

No migration and no new settings: extract, replace files, `npm install` in both folders.

## What's in Phase 6

- **Today screen:** the home page now shows who is booked today, who has arrived, who has been seen, and what needs attention (follow-ups due, waiting list, unpaid invoices). It refreshes every minute. Accountants go straight to Billing.
- **One-tap actions:** on each appointment: **Arrived** (a toggle), **Done**, **No-show** and **Remind** (sends the reminder now; one per patient every 10 minutes, and the automatic reminder is skipped afterwards). Confirm, Reschedule, Visit notes and Cancel are under **More**.
- **Getting started checklist** for admins on the Today screen (clinic details, messaging, services, team, first patient, booking page, 2FA, backups). "Hide this" removes it.
- **Settings in tabs:** Clinic, Booking, Messages, Billing, Security. Links like `/settings#booking` open a tab directly.
- **Phone friendly:** tables turn into stacked cards on small screens, and buttons are larger to tap.
- **Search and shortcuts:** `Ctrl/⌘ + K` (or `/`) searches patients and pages; `?` lists shortcuts; `g` then `t`/`p`/`a`/`b`… jumps between pages.
- **Dark mode:** the button at the bottom of the menu (Match device / Light / Dark). Printing is always light.
- **Consistent loading, error and empty messages** on every page, with a "Try again" button on errors.
- **API:** `GET /api/today`, `PATCH /api/appointments/:id/arrival`, `POST /api/appointments/:id/remind` (all documented in `/api/docs`).

## Upgrading from Phase 5 to Phase 6

No migration and no new settings. Extract, replace files, run `npm install` in both folders as usual. Two optional fields are added to appointments the first time they are used.

## What's in Phase 5

- **Password reset:** "Forgot password?" on the sign-in page emails a link (works once, for one hour). Changing or resetting a password signs that account out on every other device. Needs email (Resend) set up.
- **Two-step sign-in (2FA):** under **Account**, anyone can turn on codes from an authenticator app (Google/Microsoft Authenticator, Authy…), with 10 single-use recovery codes. Five wrong codes lock the step for 15 minutes. An admin can turn it off for a colleague who lost their phone (Doctors → Reset two-step) and can sign anyone out everywhere.
- **Job queue:** reminders, follow-ups, feedback requests, waiting-list offers and backups now run as jobs stored in MongoDB: failed runs are retried (30 s, 1 min, 2 min… up to 1 h), several server instances never run the same job twice, and admins see everything under **Background jobs** (with a retry button). A job that keeps failing raises an alert.
- **Encrypted backups:** set `BACKUP_KEY` and the whole database is backed up every night (AES-256-GCM, compressed, last 14 kept). `npm run backup` makes one now; `npm run restore -- <file>` checks a backup, and `--yes` restores it (see below).
- **CSV import:** Patients → Import (CSV), admins only. The file is checked first and every problem is shown by row; nothing is saved until you confirm. Existing phone numbers are skipped, so importing twice is safe. A template is on the page.
- **API docs:** `/api/docs` (readable) and `/api/docs/openapi.json`. A test checks that every route is documented.
- **Docker and CI:** `docker-compose.yml` runs everything; `.github/workflows/ci.yml` runs the tests, a full check against a real MongoDB (including backup and restore), the frontend build and both Docker builds.

## Upgrading from Phase 4 to Phase 5

No migration is needed. Run `npm install` in both folders.

- Everyone stays signed in. From now on, changing a password ends that account's other sessions.
- Set `BACKUP_KEY` in `backend/.env` to turn on nightly backups, and **store that passphrase somewhere other than the server** (a password manager). A backup cannot be restored without it.
- Password-reset emails use the same Resend settings as patient emails (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`) and `FRONTEND_URL` for the link.

## Backups

```
cd backend
npm run backup                                            # make one now (needs BACKUP_KEY)
npm run restore -- backups/backup-20261128-023000.hfbk     # check it: decrypts and counts, changes nothing
npm run restore -- backups/backup-...hfbk --yes            # restore into an EMPTY database
npm run restore -- backups/backup-...hfbk --yes --drop     # replace the current data
```

Stop the server while restoring. A wrong key or a damaged file is detected before anything is written.
Copy the backup files somewhere off the server too (another disk, cloud storage): a backup on the same machine does not help if the machine is lost.
If you use MongoDB Atlas, its own backups and encryption at rest are a good addition to these.

## Running with Docker

1. Copy `backend/.env.example` to `backend/.env` and fill it in (`JWT_SECRET`, email, `BACKUP_KEY`…). `MONGODB_URI` is ignored under Docker.
2. `docker compose up -d --build`
3. Open http://localhost:3000 (API on http://localhost:5000, docs at http://localhost:5000/api/docs).

Data is kept in Docker volumes (`mongo-data`, `backups`). On a real server, put HTTPS in front and change the addresses in `docker-compose.yml` to your domain (the frontend's API address is built in, so rebuild after changing it).

## Quick start

```bash
cd backend && cp .env.example .env   # fill in MONGODB_URI and JWT_SECRET at minimum
npm install && npm run dev

cd ../frontend && cp .env.local.example .env.local
npm install && npm run dev
```

Open http://localhost:3000/register to create the first clinic and its admin account.

## Upgrading an existing (pre-Phase 1) database

Do this **before** starting the new backend. From `backend/`:

```bash
node scripts/migratePhase1.js --clinic-name "Your Clinic Name"                 # dry run: shows what would change
node scripts/migratePhase1.js --clinic-name "Your Clinic Name" --apply         # saves
```

Optional flags: `--timezone Asia/Kolkata`, `--country IN`. The script creates one clinic, attaches every existing
doctor, patient, appointment and message to it, and rebuilds the indexes. Existing users must sign in again afterwards.
Back up the database first.

## Upgrading from Phase 1 to Phase 2

No migration script is needed. Add the new settings to `backend/.env` (see `backend/.env.example`): at least `FRONTEND_URL`
(the public address of the dashboard; it is used in the links sent to patients).

Things to know before restarting:

- **Feedback requests are on by default.** The first run after the upgrade will ask patients whose visit was marked completed in the last 3 days for feedback. To avoid that, turn "Send feedback requests" off under Settings first, or set `FEEDBACK_MAX_AGE_DAYS=0`.
- **Existing patients are treated as having consented** to messages. Anyone who replies STOP is excluded from then on.
- WhatsApp only lets you start a conversation with an approved template. Waiting-list offers and feedback requests need their own templates (`WHATSAPP_TEMPLATE_WAITLIST`, `WHATSAPP_TEMPLATE_FEEDBACK`) or they fall back to email. Hindi templates use the `_HI` variants.
- Email needs `RESEND_FROM_EMAIL` set to an address on a domain you verified in Resend.

## Letting more clinics sign up

By default only the first clinic can be created (at `/register`). Set `ALLOW_CLINIC_SIGNUP=true` in `backend/.env`
to let anyone create a new clinic; leave it off if you add clinics yourself.

## Tests

- `cd backend && npm test` — 143 tests, no database needed (models are replaced by an in-memory stand-in).
- `npm run smoke` — an end-to-end check against a running server and an empty real MongoDB (used in CI; it creates a clinic, so never run it against real data).

## Production checklist

- `NODE_ENV=production`, a random `JWT_SECRET` (32+ chars), and `CORS_ORIGIN` set to your frontend URL.
- `WHATSAPP_APP_SECRET` set (webhooks are rejected without it in production).
- WhatsApp business-initiated messages need approved templates: set `WHATSAPP_TEMPLATE_*`.
- `BACKUP_KEY` set, and backups copied off the server regularly. Test a restore once.
- Turn on two-step sign-in for every admin account (Account page).
- Several instances can all run the job queue; use `ENABLE_CRON=false` only for instances that should serve requests only.
