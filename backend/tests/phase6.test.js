// Phase 6 tests: one-tap arrival, send-a-reminder-now, the Today overview and the getting-started checklist.
// No MongoDB or network needed: models use tests/helpers/memdb.js and email sending is captured.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.RESEND_API_KEY = "re_test_key";
process.env.RESEND_FROM_EMAIL = "clinic@example.com";
process.env.FRONTEND_URL = "https://clinic.example.com";
process.env.TRUST_PROXY = "1";
delete process.env.BACKUP_KEY;
delete process.env.WHATSAPP_TOKEN;

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { DateTime } = require("luxon");

const { app } = require("../server");
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Visit = require("../models/Visit");
const Invoice = require("../models/Invoice");
const Service = require("../models/Service");
const Waitlist = require("../models/Waitlist");
const Notification = require("../models/Notification");
const MessageLog = require("../models/MessageLog");
const AuditLog = require("../models/AuditLog");
const { install } = require("./helpers/memdb");
const { countToday } = require("../controllers/todayController");

// ================================ setup ================================
const CLINIC = "507f1f77bcf86cd7994391d1";
const OTHER = "507f1f77bcf86cd7994391d2";
const ZONE = "Asia/Kolkata";
const clinics = [
  { _id: CLINIC, name: "Sunrise Clinic", active: true, timezone: ZONE, locale: "en-IN", country: "IN", currency: "INR", defaultCountryCode: "+91", phone: "", address: "", slug: "", settings: { defaultLanguage: "en", slotMinutes: 30, workingHours: [] }, billing: {}, publicBooking: {} },
  { _id: OTHER, name: "Other Clinic", active: true, timezone: "UTC", country: "GB", currency: "GBP", defaultCountryCode: "+44", settings: { slotMinutes: 30, workingHours: [] }, billing: {}, publicBooking: {} },
];
const db = { doctors: [], patients: [], appointments: [], visits: [], invoices: [], services: [], waitlist: [], notifications: [], messages: [], audit: [] };

const ADMIN = "507f1f77bcf86cd799439b01";
const DOCTOR = "507f1f77bcf86cd799439b02";
const RECEPTION = "507f1f77bcf86cd799439b03";
const ACCOUNTANT = "507f1f77bcf86cd799439b04";
const OTHER_ADMIN = "507f1f77bcf86cd799439b05";
const row = (id) => db.doctors.find((d) => d._id === id);
const tokenFor = (id) => jwt.sign({ id, v: 0 }, process.env.JWT_SECRET);

async function seedPeople() {
  for (const k of Object.keys(db)) db[k].length = 0;
  // each account gets its own twoFactor object (a shared one would let a change to one leak into the others)
  const base = () => ({ active: true, tokenVersion: 0, twoFactor: { enabled: false }, password: "x" });
  db.doctors.push(
    { ...base(), _id: ADMIN, clinic: CLINIC, name: "Asha Admin", email: "asha@example.com", role: "admin" },
    { ...base(), _id: DOCTOR, clinic: CLINIC, name: "Dev Doctor", email: "dev@example.com", role: "doctor" },
    { ...base(), _id: RECEPTION, clinic: CLINIC, name: "Rita Reception", email: "rita@example.com", role: "receptionist" },
    { ...base(), _id: ACCOUNTANT, clinic: CLINIC, name: "Arun Accounts", email: "arun@example.com", role: "accountant" },
    { ...base(), _id: OTHER_ADMIN, clinic: OTHER, name: "Other Admin", email: "other@example.com", role: "admin" }
  );
}

async function mkPatient(name, extra = {}, clinic = CLINIC) {
  return Patient.create({ clinic, name, phone: `+9198${String(Math.random()).slice(2, 10)}`, email: `${name.toLowerCase().replace(/\W/g, "")}@example.com`, preferredChannel: "email", ...extra });
}
const inHours = (h) => new Date(Date.now() + h * 3600 * 1000);
async function mkAppt(patient, extra = {}) {
  return Appointment.create({ clinic: CLINIC, patient: patient._id, doctor: DOCTOR, scheduledAt: inHours(3), status: "scheduled", ...extra });
}
const storedAppt = (id) => db.appointments.find((a) => String(a._id) === String(id));

// Emails are captured instead of sent; set failEmails to make the provider refuse
const emails = [];
let failEmails = false;
const realFetch = global.fetch;
let server;
let base;

test.before(async () => {
  install(Doctor, db.doctors, { unique: [["email"]] });
  install(Patient, db.patients, { unique: [["clinic", "phone"]] });
  install(Appointment, db.appointments);
  install(Visit, db.visits);
  install(Invoice, db.invoices);
  install(Service, db.services);
  install(Waitlist, db.waitlist);
  install(Notification, db.notifications);
  install(MessageLog, db.messages);
  install(AuditLog, db.audit);
  Clinic.findById = async (id) => clinics.find((c) => String(c._id) === String(id)) || null;

  global.fetch = async (url, opts = {}) => {
    if (String(url).includes("api.resend.com")) {
      if (failEmails) return new Response(JSON.stringify({ message: "provider down" }), { status: 500, headers: { "content-type": "application/json" } });
      emails.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ id: `em_${emails.length}` }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return realFetch(url, opts);
  };
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  global.fetch = realFetch;
  server.close();
});
test.beforeEach(async () => {
  emails.length = 0;
  failEmails = false;
  clinics[0].phone = "";
  clinics[0].address = "";
  clinics[0].slug = "";
  clinics[0].publicBooking = {};
  delete process.env.BACKUP_KEY;
  await seedPeople();
});

let ipSeq = 0;
const call = async (p, { method = "GET", as = ADMIN, body } = {}) => {
  ipSeq += 1;
  const res = await realFetch(`${base}/api${p}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": `10.6.${(ipSeq >> 8) & 255}.${ipSeq & 255}`,
      ...(as ? { Authorization: `Bearer ${tokenFor(as)}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  return { status: res.status, data };
};
const settle = () => new Promise((r) => setTimeout(r, 60));

// ================================ arrival ================================

test("arrival: one tap marks a patient as arrived, a second tap changes nothing, undo clears it", async () => {
  const p = await mkPatient("Anita Rao");
  const a = await mkAppt(p);

  const r1 = await call(`/appointments/${a._id}/arrival`, { method: "PATCH", body: { arrived: true } });
  assert.equal(r1.status, 200);
  assert.ok(r1.data.arrivedAt, "arrivedAt is set");
  const first = new Date(storedAppt(a._id).arrivedAt).getTime();

  await new Promise((r) => setTimeout(r, 20));
  const r2 = await call(`/appointments/${a._id}/arrival`, { method: "PATCH", body: { arrived: true } });
  assert.equal(r2.status, 200);
  assert.equal(new Date(storedAppt(a._id).arrivedAt).getTime(), first, "the arrival time is not overwritten by a repeat tap");

  const r3 = await call(`/appointments/${a._id}/arrival`, { method: "PATCH", body: { arrived: false } });
  assert.equal(r3.status, 200);
  assert.equal(storedAppt(a._id).arrivedAt, null);

  const actions = db.audit.map((x) => x.action);
  assert.deepEqual(actions.filter((x) => x.startsWith("arriv")), ["arrived", "arrival_undone"], "audited once each, repeats are not logged");
});

test("arrival: bad input, finished appointments, other clinics and roles without the permission are refused", async () => {
  const p = await mkPatient("Anita Rao");
  const a = await mkAppt(p);
  const done = await mkAppt(p, { status: "completed" });
  const cancelled = await mkAppt(p, { status: "cancelled" });

  assert.equal((await call(`/appointments/${a._id}/arrival`, { method: "PATCH", body: { arrived: "yes" } })).status, 400);
  assert.equal((await call(`/appointments/${a._id}/arrival`, { method: "PATCH", body: {} })).status, 400);
  assert.equal((await call(`/appointments/${done._id}/arrival`, { method: "PATCH", body: { arrived: true } })).status, 400);
  assert.equal((await call(`/appointments/${cancelled._id}/arrival`, { method: "PATCH", body: { arrived: true } })).status, 400);
  assert.equal((await call(`/appointments/not-an-id/arrival`, { method: "PATCH", body: { arrived: true } })).status, 400);
  assert.equal((await call(`/appointments/${a._id}/arrival`, { method: "PATCH", as: OTHER_ADMIN, body: { arrived: true } })).status, 404, "another clinic cannot see it");
  assert.equal((await call(`/appointments/${a._id}/arrival`, { method: "PATCH", as: ACCOUNTANT, body: { arrived: true } })).status, 403);
  assert.equal(storedAppt(a._id).arrivedAt ?? null, null, "nothing changed");
});

test("arrival: a receptionist can use it", async () => {
  const a = await mkAppt(await mkPatient("Anita Rao"));
  assert.equal((await call(`/appointments/${a._id}/arrival`, { method: "PATCH", as: RECEPTION, body: { arrived: true } })).status, 200);
});

// ================================ send a reminder now ================================

test("remind: sends the reminder by email once, and marks it so the automatic one does not repeat it", async () => {
  const p = await mkPatient("Anita Rao");
  const a = await mkAppt(p);

  const r = await call(`/appointments/${a._id}/remind`, { method: "POST" });
  assert.equal(r.status, 200);
  assert.equal(r.data.sent, true);
  assert.equal(r.data.channel, "email");
  assert.equal(emails.length, 1);
  assert.equal([].concat(emails[0].to)[0], p.email);

  const s = storedAppt(a._id);
  assert.ok(s.manualReminderAt, "the manual reminder time is saved");
  assert.ok(s.reminder24hSentAt, "the automatic reminder is marked as already sent");
  assert.ok(db.audit.some((x) => x.action === "reminder_sent"));
  assert.ok(db.messages.some((m) => m.type === "reminder_24h" && m.status === "sent"), "logged in the message log");
});

test("remind: two quick taps send one message, then it works again after the cooldown", async () => {
  const a = await mkAppt(await mkPatient("Anita Rao"));

  const [r1, r2] = await Promise.all([call(`/appointments/${a._id}/remind`, { method: "POST" }), call(`/appointments/${a._id}/remind`, { method: "POST" })]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 429]);
  assert.equal(emails.length, 1, "only one message went out");

  const again = await call(`/appointments/${a._id}/remind`, { method: "POST" });
  assert.equal(again.status, 429);
  assert.match(again.data.message, /wait/i);

  storedAppt(a._id).manualReminderAt = new Date(Date.now() - 11 * 60 * 1000);
  const later = await call(`/appointments/${a._id}/remind`, { method: "POST" });
  assert.equal(later.status, 200, "sendable again after 10 minutes");
  assert.equal(emails.length, 2);
});

test("remind: refused for opted-out patients, finished and past appointments, and other clinics", async () => {
  const optedOut = await mkPatient("Opted Out", { messagingOptOut: true });
  const normal = await mkPatient("Anita Rao");
  const a1 = await mkAppt(optedOut);
  const a2 = await mkAppt(normal, { status: "completed" });
  const a3 = await mkAppt(normal, { scheduledAt: inHours(-5) });
  const a4 = await mkAppt(normal);

  const r1 = await call(`/appointments/${a1._id}/remind`, { method: "POST" });
  assert.equal(r1.status, 400);
  assert.match(r1.data.message, /not to receive messages/);
  assert.equal(storedAppt(a1._id).manualReminderAt ?? null, null, "the claim is released, so nothing is blocked");

  assert.equal((await call(`/appointments/${a2._id}/remind`, { method: "POST" })).status, 400);
  assert.equal((await call(`/appointments/${a3._id}/remind`, { method: "POST" })).status, 400);
  assert.equal((await call(`/appointments/${a4._id}/remind`, { method: "POST", as: OTHER_ADMIN })).status, 404);
  assert.equal((await call(`/appointments/${a4._id}/remind`, { method: "POST", as: ACCOUNTANT })).status, 403);
  assert.equal(emails.length, 0, "no message was sent in any of these cases");
});

test("remind: when the provider fails the staff member is told, and they can try again straight away", async () => {
  const a = await mkAppt(await mkPatient("Anita Rao"));

  failEmails = true;
  const bad = await call(`/appointments/${a._id}/remind`, { method: "POST" });
  assert.equal(bad.status, 502);
  assert.match(bad.data.message, /could not be sent/);
  assert.equal(storedAppt(a._id).manualReminderAt ?? null, null, "the claim was released");
  assert.equal(storedAppt(a._id).reminder24hSentAt ?? null, null, "the automatic reminder is still due");

  failEmails = false;
  const good = await call(`/appointments/${a._id}/remind`, { method: "POST" });
  assert.equal(good.status, 200);
  assert.equal(emails.length, 1);
});

// ================================ Today overview ================================

const startOfToday = () => DateTime.now().setZone(ZONE).startOf("day");

test("today: counts and the schedule cover only today's appointments of this clinic", async () => {
  const day = startOfToday();
  const pa = await mkPatient("Arrived Anil");
  const pb = await mkPatient("Expected Esha");
  const pc = await mkPatient("Confirmed Chitra");
  const pd = await mkPatient("Done Dhruv");
  const pn = await mkPatient("Noshow Naina");
  const px = await mkPatient("Cancelled Chetan");
  const pt = await mkPatient("Tomorrow Tara");
  const po = await mkPatient("Other Clinic Patient", {}, OTHER);

  await mkAppt(pa, { scheduledAt: day.plus({ hours: 9 }).toJSDate(), arrivedAt: new Date() });
  await mkAppt(pb, { scheduledAt: day.plus({ hours: 10 }).toJSDate() });
  await mkAppt(pc, { scheduledAt: day.plus({ hours: 11 }).toJSDate(), status: "confirmed" });
  await mkAppt(pd, { scheduledAt: day.plus({ hours: 12 }).toJSDate(), status: "completed", arrivedAt: new Date() });
  await mkAppt(pn, { scheduledAt: day.plus({ hours: 13 }).toJSDate(), status: "no-show" });
  await mkAppt(px, { scheduledAt: day.plus({ hours: 14 }).toJSDate(), status: "cancelled" });
  await mkAppt(pt, { scheduledAt: day.plus({ days: 1, hours: 9 }).toJSDate() });
  await mkAppt(pt, { scheduledAt: day.minus({ days: 1 }).plus({ hours: 9 }).toJSDate() });
  await Appointment.create({ clinic: OTHER, patient: po._id, doctor: "other", scheduledAt: day.plus({ hours: 9 }).toJSDate(), status: "scheduled" });

  const r = await call("/today");
  assert.equal(r.status, 200);
  assert.equal(r.data.date, day.toFormat("yyyy-MM-dd"));
  assert.equal(r.data.timezone, ZONE);
  assert.ok(Math.abs(new Date(r.data.now).getTime() - Date.now()) < 5000, "the server time is included");
  assert.deepEqual(r.data.counts, { total: 6, expected: 2, waiting: 1, done: 1, noShow: 1, cancelled: 1 });
  assert.equal(r.data.appointments.length, 6);
  const times = r.data.appointments.map((a) => new Date(a.scheduledAt).getTime());
  assert.deepEqual(times, [...times].sort((x, y) => x - y), "in time order");
  assert.equal(r.data.appointments[0].patient.name, "Arrived Anil", "patients are filled in");
  assert.ok(r.data.appointments[0].arrivedAt, "the arrival time is included");
});

test("today: countToday classifies every status exactly once", () => {
  const list = [
    { status: "scheduled" },
    { status: "scheduled", arrivedAt: new Date() },
    { status: "confirmed", arrivedAt: new Date() },
    { status: "completed", arrivedAt: new Date() },
    { status: "no-show" },
    { status: "cancelled" },
  ];
  const c = countToday(list);
  assert.deepEqual(c, { total: 6, expected: 1, waiting: 2, done: 1, noShow: 1, cancelled: 1 });
  assert.equal(c.expected + c.waiting + c.done + c.noShow + c.cancelled, c.total);
});

test("today: follow-ups due list patients who are overdue and have not rebooked, without clinical details", async () => {
  const day = startOfToday();
  const due = await mkPatient("Due Deepa");
  const dueToday = await mkPatient("Today Tanvi");
  const rebooked = await mkPatient("Rebooked Ravi");
  const old = await mkPatient("Old Omkar");
  const later = await mkPatient("Later Lata");
  const outside = await mkPatient("Elsewhere Eva", {}, OTHER);

  const visit = (patient, followUpDate, extra = {}) =>
    Visit.create({ clinic: CLINIC, patient: patient._id, doctor: DOCTOR, followUpDate, diagnosis: "SECRET DIAGNOSIS", notes: "SECRET NOTES", ...extra });
  await visit(due, day.minus({ days: 2 }).toJSDate());
  await visit(due, day.minus({ days: 10 }).toJSDate()); // an older one for the same patient: listed once
  await visit(dueToday, day.plus({ hours: 8 }).toJSDate());
  await visit(rebooked, day.minus({ days: 1 }).toJSDate());
  await mkAppt(rebooked, { scheduledAt: inHours(48) }); // already has a future appointment
  await visit(old, day.minus({ days: 45 }).toJSDate());
  await visit(later, day.plus({ days: 2 }).toJSDate());
  await Visit.create({ clinic: OTHER, patient: outside._id, doctor: "x", followUpDate: day.minus({ days: 1 }).toJSDate() });

  const r = await call("/today", { as: RECEPTION });
  assert.equal(r.status, 200);
  const names = r.data.followUps.map((f) => f.patient.name);
  assert.deepEqual(names, ["Due Deepa", "Today Tanvi"], "oldest first; rebooked, too old, future and other-clinic patients left out");
  assert.deepEqual(Object.keys(r.data.followUps[0]).sort(), ["daysOverdue", "doctor", "followUpDate", "patient", "visitId"]);
  assert.deepEqual(r.data.followUps.map((f) => f.daysOverdue), [2, 0], "days past the follow-up date, in the clinic's timezone");
  assert.ok(!JSON.stringify(r.data).includes("SECRET"), "no diagnosis or notes reach the front desk");
});

test("today: unpaid invoices and the waiting list are counted for this clinic only", async () => {
  const p = await mkPatient("Anita Rao");
  const inv = (status, clinic = CLINIC) => Invoice.create({ clinic, patient: p._id, status, total: 100 });
  await inv("unpaid");
  await inv("partial");
  await inv("paid");
  await inv("draft");
  await inv("void");
  await inv("unpaid", OTHER);
  await Waitlist.create({ clinic: CLINIC, patient: p._id, status: "waiting" });
  await Waitlist.create({ clinic: CLINIC, patient: p._id, status: "offered" });
  await Waitlist.create({ clinic: CLINIC, patient: p._id, status: "booked" });
  await Waitlist.create({ clinic: OTHER, patient: p._id, status: "waiting" });

  const r = await call("/today", { as: RECEPTION });
  assert.equal(r.data.unpaidInvoices, 2);
  assert.equal(r.data.waitlist, 2);
});

test("today: accountants have no schedule (403) and the setup checklist is for admins only", async () => {
  assert.equal((await call("/today", { as: ACCOUNTANT })).status, 403);
  assert.equal((await call("/today", { as: null })).status, 401);

  const doctor = await call("/today", { as: DOCTOR });
  const reception = await call("/today", { as: RECEPTION });
  const admin = await call("/today", { as: ADMIN });
  assert.equal(doctor.data.setup, null);
  assert.equal(reception.data.setup, null);
  assert.ok(admin.data.setup && Array.isArray(admin.data.setup.items));
});

// ================================ getting-started checklist ================================

const stepMap = (r) => Object.fromEntries(r.data.setup.items.map((i) => [i.key, i.done]));

test("checklist: a brand-new clinic has most steps open, and each real action ticks its step", async () => {
  // a new clinic has only its admin: remove the other staff the shared seed adds
  for (const id of [DOCTOR, RECEPTION, ACCOUNTANT]) db.doctors.splice(db.doctors.findIndex((d) => d._id === id), 1);
  let s = stepMap(await call("/today"));
  assert.deepEqual(s, { details: false, messaging: true, services: false, team: false, patient: false, appointment: false, booking: false, twoFactor: false, backups: false });

  clinics[0].phone = "9876543210";
  clinics[0].address = "1 Main Road";
  assert.equal(stepMap(await call("/today")).details, true, "needs both phone and address");

  const p = await mkPatient("Anita Rao");
  assert.equal(stepMap(await call("/today")).patient, true);
  assert.equal(stepMap(await call("/today")).appointment, false);
  await mkAppt(p);
  assert.equal(stepMap(await call("/today")).appointment, true);

  await Service.create({ clinic: CLINIC, name: "Consultation", price: 50000 });
  assert.equal(stepMap(await call("/today")).services, true);

  clinics[0].publicBooking = { enabled: true };
  assert.equal(stepMap(await call("/today")).booking, false, "booking needs an address (slug) too");
  clinics[0].slug = "sunrise";
  assert.equal(stepMap(await call("/today")).booking, true);

  row(ADMIN).twoFactor.enabled = true;
  assert.equal(stepMap(await call("/today")).twoFactor, true);

  process.env.BACKUP_KEY = "a-long-passphrase-for-tests";
  assert.equal(stepMap(await call("/today")).backups, true);
  process.env.BACKUP_SCHEDULE = "off";
  assert.equal(stepMap(await call("/today")).backups, false, "switching the schedule off un-ticks it");
  delete process.env.BACKUP_SCHEDULE;

  s = stepMap(await call("/today"));
  assert.equal(s.team, false, "the admin alone is not a team");
  db.doctors.push({ _id: "507f1f77bcf86cd799439b99", clinic: CLINIC, name: "New", email: "new@example.com", role: "doctor", active: true, tokenVersion: 0, twoFactor: { enabled: false } });
  assert.equal(stepMap(await call("/today")).team, true);
});

test("checklist: two-step status is the signed-in admin's own, not someone else's", async () => {
  row(DOCTOR).twoFactor.enabled = true;
  assert.equal(stepMap(await call("/today", { as: ADMIN })).twoFactor, false);
});

test("checklist: other clinics' data does not tick this clinic's steps", async () => {
  await mkPatient("Elsewhere Eva", {}, OTHER);
  await Service.create({ clinic: OTHER, name: "Consultation", price: 100 });
  const s = stepMap(await call("/today"));
  assert.equal(s.patient, false);
  assert.equal(s.services, false);
});

test("the new routes are in the API documentation", () => {
  const { OPS } = require("../docs/openapi");
  const listed = new Set(OPS.map((o) => `${o.method.toUpperCase()} ${o.path}`));
  for (const r of ["POST /api/appointments/{id}/undo", "PATCH /api/appointments/{id}/arrival", "POST /api/appointments/{id}/remind", "GET /api/today"]) assert.ok(listed.has(r), r);
});

// ================================ undo ================================

const setStatus = (a, status, as = RECEPTION) => call(`/appointments/${a._id}/status`, { method: "PATCH", as, body: { status } });
const undo = (a, as = RECEPTION) => call(`/appointments/${a._id}/undo`, { method: "POST", as });

test("undo: Done and No-show can be taken back straight away, restoring the earlier status", async () => {
  const p = await mkPatient("Anita Rao");
  const a = await mkAppt(p, { status: "confirmed" });
  assert.equal((await setStatus(a, "completed")).status, 200);
  assert.ok(storedAppt(a._id).completedAt);
  const r = await undo(a);
  assert.equal(r.status, 200);
  assert.equal(r.data.status, "confirmed");
  assert.equal(storedAppt(a._id).completedAt, null, "completion time cleared");
  assert.equal((await undo(a)).status, 409, "a second undo is refused");

  const b = await mkAppt(p);
  await setStatus(b, "no-show");
  assert.equal((await undo(b)).data.status, "scheduled");

  // Attended (no-show -> completed) goes back to no-show
  const c = await mkAppt(p);
  await setStatus(c, "no-show");
  await setStatus(c, "completed");
  assert.equal((await undo(c)).data.status, "no-show");
  assert.ok(db.audit.some((x) => x.action === "status_undone"), "audited");
});

test("undo: refused after two minutes, after a bill, after another change, for cancel, and across clinics", async () => {
  const p = await mkPatient("Anita Rao");
  const late = await mkAppt(p);
  await setStatus(late, "completed");
  storedAppt(late._id).statusUndo.at = new Date(Date.now() - 3 * 60 * 1000);
  assert.equal((await undo(late)).status, 409, "too late");

  const billed = await mkAppt(p);
  await setStatus(billed, "completed");
  await Invoice.create({ clinic: CLINIC, patient: p._id, appointment: billed._id, number: "INV-9", status: "unpaid", total: 100, amountPaid: 0 });
  const rb = await undo(billed);
  assert.equal(rb.status, 409, "a bill exists");
  assert.match(rb.data.message || rb.data.error || "", /bill/i);

  const cancelled = await mkAppt(p);
  await setStatus(cancelled, "cancelled");
  assert.equal((await undo(cancelled)).status, 409, "cancel is not a one-tap action");

  const moved = await mkAppt(p);
  await setStatus(moved, "no-show");
  storedAppt(moved._id).status = "completed"; // something else changed it since (e.g. a visit was finished)
  assert.equal((await undo(moved)).status, 409);

  const fresh = await mkAppt(p);
  await setStatus(fresh, "no-show");
  assert.equal((await undo(fresh, OTHER_ADMIN)).status, 404, "other clinic");
  assert.equal((await undo(fresh, ACCOUNTANT)).status, 403, "no appointment permission");
  assert.equal(storedAppt(fresh._id).status, "no-show");
});

test("settle helper is available (keeps background writes from leaking into the next test)", async () => {
  await settle();
});
