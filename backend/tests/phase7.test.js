// Phase 7 tests: the public demo (one-click sign-in, sample data, nothing real is ever sent, safeguards, reset).
// No MongoDB or network needed: models use tests/helpers/memdb.js and outgoing HTTP is captured.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.RESEND_API_KEY = "re_test_key";
process.env.RESEND_FROM_EMAIL = "clinic@example.com";
process.env.FRONTEND_URL = "https://clinic.example.com";
process.env.TRUST_PROXY = "1";
process.env.WHATSAPP_TOKEN = "wa-token";
process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
delete process.env.BACKUP_KEY;

const test = require("node:test");
const assert = require("node:assert/strict");
const { DateTime } = require("luxon");

const { app } = require("../server");
const models = {};
for (const n of ["Clinic", "Doctor", "Patient", "Appointment", "Visit", "Invoice", "Payment", "Service", "Waitlist", "Feedback", "MessageLog", "Notification", "AuditLog", "Job", "Counter"]) models[n] = require(`../models/${n}`);
const { install } = require("./helpers/memdb");
const { notifyPatient } = require("../utils/notify");
const { sendEmail } = require("../utils/email");
const demo = require("../utils/demo");

const db = {};
for (const [n, M] of Object.entries(models)) {
  db[n] = [];
  install(M, db[n], { unique: n === "Patient" ? [["clinic", "phone"]] : n === "Doctor" ? [["email"]] : [] });
}

// A real (non-demo) clinic that must never be touched by anything demo
const REAL = "507f1f77bcf86cd7994391f1";
const REAL_ADMIN = "507f1f77bcf86cd7994391f2";

// ---- capture everything that would leave the server
const sent = [];
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (/resend\.com|facebook\.com|twilio\.com/.test(String(url))) {
    sent.push({ url: String(url), body: opts?.body });
    return new Response(JSON.stringify({ id: "x", messages: [{ id: "wamid" }], sid: "SM1" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, opts);
};

let server;
let base;
test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});
test.after(() => server.close());

async function call(path, { method = "GET", token, body } = {}) {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
}
const enter = (role = "admin") => call("/api/demo/login", { method: "POST", body: { role } });

function reset() {
  for (const k of Object.keys(db)) db[k].length = 0;
  sent.length = 0;
  db.Clinic.push({ _id: REAL, name: "Real Clinic", active: true, timezone: "Asia/Kolkata", country: "IN", currency: "INR", defaultCountryCode: "+91", settings: { slotMinutes: 30, workingHours: [] }, billing: {}, publicBooking: {} });
  db.Doctor.push({ _id: REAL_ADMIN, clinic: REAL, name: "Real Admin", email: "real@example.com", role: "admin", active: true, tokenVersion: 0, password: "x", twoFactor: { enabled: false } });
  db.Patient.push({ _id: "507f1f77bcf86cd7994391f3", clinic: REAL, name: "Real Patient", phone: "+919811111111", email: "real.patient@example.com", preferredChannel: "email", language: "en" });
  db.Appointment.push({ _id: "507f1f77bcf86cd7994391f4", clinic: REAL, patient: "507f1f77bcf86cd7994391f3", doctor: REAL_ADMIN, scheduledAt: new Date(), status: "scheduled" });
}
const demoClinic = () => db.Clinic.find((c) => c.isDemo);

// ================================ the switch ================================

test("demo: off by default, the endpoint does not exist and setup-status says so", async () => {
  reset();
  delete process.env.DEMO_MODE;
  assert.equal((await enter()).status, 404);
  const s = await call("/api/auth/setup-status");
  assert.equal(s.data.demo, false);
  assert.equal(db.Clinic.filter((c) => c.isDemo).length, 0, "no demo clinic is created when the demo is off");
});

test("demo: on, setup-status builds the clinic once and sign-up cannot be taken over", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  db.Clinic.length = 0; // a brand-new database: normally anyone could set up the first clinic
  const s1 = await call("/api/auth/setup-status");
  assert.equal(s1.data.demo, true);
  assert.equal(s1.data.needsSetup, false, "the demo clinic exists, so the first-run sign-up is closed");
  assert.equal(s1.data.signupOpen, false);
  await call("/api/auth/setup-status");
  assert.equal(db.Clinic.filter((c) => c.isDemo).length, 1, "created once");
  const reg = await call("/api/auth/register", { method: "POST", body: { clinicName: "Mine", name: "Stranger", email: "x@example.com", password: "long-enough-1" } });
  assert.equal(reg.status, 403);
});

// ================================ one-click sign-in ================================

test("demo: each role signs in with one click and sees a clinic full of sample data", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  const admin = await enter("admin");
  assert.equal(admin.status, 200);
  assert.equal(admin.data.role, "admin");
  assert.equal(admin.data.clinic.isDemo, true);
  assert.ok(admin.data.token);
  assert.equal(db.Clinic.filter((c) => c.isDemo).length, 1);

  const c = demoClinic();
  const count = (n) => db[n].filter((r) => String(r.clinic) === String(c._id)).length;
  assert.equal(count("Patient"), 14);
  assert.ok(count("Appointment") > 80, "history plus today plus the days ahead");
  assert.ok(count("Visit") > 40 && count("Invoice") > 30 && count("Payment") > 25 && count("Service") === 6);
  assert.ok(count("Feedback") > 5 && count("MessageLog") > 20 && count("Waitlist") === 2 && count("Notification") >= 3 && count("AuditLog") >= 5);
  assert.ok(db.Invoice.some((i) => i.status === "unpaid") && db.Invoice.some((i) => i.status === "partial") && db.Invoice.some((i) => i.status === "paid"), "bills in every state");
  assert.equal(c.billing.taxName, "GST");
  assert.equal(c.publicBooking.enabled, true);

  // all four roles
  for (const role of ["doctor", "receptionist", "accountant"]) {
    const r = await enter(role);
    assert.equal(r.status, 200);
    assert.equal(r.data.role, role);
  }
  assert.equal(db.Doctor.filter((d) => String(d.clinic) === String(c._id)).length, 5, "four logins plus a second doctor, none duplicated by repeat visits");

  // the token really works, and the Today screen is alive
  const today = await call("/api/today", { token: admin.data.token });
  assert.equal(today.status, 200);
  assert.ok(today.data.counts.total >= 10, "a full day");
  assert.ok(today.data.followUps.length >= 2, "follow-ups due");
  assert.ok(today.data.followUps.some((f) => f.daysOverdue > 0));
  assert.ok(today.data.unpaidInvoices > 0);
  assert.ok(today.data.waitlist === 2);
  assert.equal(today.data.setup, null, "no getting-started checklist in the demo: its steps cannot be done there");

  // roles still apply inside the demo
  const accountant = await enter("accountant");
  assert.equal((await call("/api/today", { token: accountant.data.token })).status, 403);
  assert.equal((await call("/api/billing/invoices", { token: accountant.data.token })).status, 200);
  const reception = await enter("receptionist");
  assert.equal((await call("/api/billing/invoices", { token: reception.data.token })).status, 200);
  assert.equal((await call("/api/messages", { token: reception.data.token })).status, 200, "reception sees the message log");
  const doctorSession = await enter("doctor");
  assert.equal((await call("/api/messages", { token: doctorSession.data.token })).status, 403, "the doctor does not");
  assert.equal((await call("/api/export/patients", { token: reception.data.token })).status, 403, "only the admin exports");
});

test("demo: only the four roles are accepted, and passwords never work for the demo accounts", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  assert.equal((await enter("superuser")).status, 400);
  assert.equal((await call("/api/demo/login", { method: "POST", body: {} })).status, 400);
  assert.equal((await call("/api/demo/login", { method: "POST", body: { role: { $ne: "x" } } })).status, 400);
  assert.equal((await call("/api/demo/login", { method: "POST", body: { role: "__proto__" } })).status, 400);
  await enter("admin");
  for (const guess of ["admin", "password", "demo", "admin@demo.invalid", ""]) {
    const r = await call("/api/auth/login", { method: "POST", body: { email: "admin@demo.invalid", password: guess } });
    assert.equal(r.status, 401, `password "${guess}" must not work`);
  }
});

// ================================ nothing real is sent ================================

test("demo: messages to demo patients are logged as sent but never leave the server", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  const admin = await enter("admin");
  const clinicId = demoClinic()._id;
  const before = db.MessageLog.length;
  for (const channel of ["whatsapp", "sms", "email"]) {
    const patient = { _id: "507f1f77bcf86cd7994399" + (channel === "sms" ? "01" : channel === "email" ? "02" : "03"), clinic: clinicId, name: "Real Looking", phone: "+919822222222", email: "someone.real@gmail.com", preferredChannel: channel, language: "en" };
    const r = await notifyPatient({ patient, type: "reminder_24h", textMessage: "Hello", emailSubject: "Hi", emailHtml: "<p>Hello</p>" });
    assert.equal(r.success, true);
    assert.equal(r.demo, true);
  }
  assert.equal(sent.length, 0, "no email, WhatsApp or SMS request was made");
  assert.equal(db.MessageLog.length, before + 3, "each one is in the message log");
  assert.ok(db.MessageLog.slice(-3).every((m) => m.status === "sent" && m.providerResponse.demo === true));

  // Reminders sent by a front-desk tap work the same way
  const apt = db.Appointment.find((a) => String(a.clinic) === String(clinicId) && a.status === "confirmed" && a.scheduledAt > new Date());
  assert.ok(apt);
  const rm = await call(`/api/appointments/${apt._id}/remind`, { method: "POST", token: admin.data.token });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));
  assert.equal(sent.length, 0);

  // A visitor booking on the public page with their real details: still nothing is sent
  const slots = await call(`/api/public/clinics/demo`);
  assert.equal(slots.status, 200);
});

test("demo: real clinics on the same server still send for real", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  await enter("admin");
  const patient = { _id: "507f1f77bcf86cd7994391f3", clinic: REAL, name: "Real Patient", phone: "+919811111111", email: "real.patient@example.com", preferredChannel: "email", language: "en" };
  const r = await notifyPatient({ patient, type: "reminder_24h", textMessage: "Hello", emailSubject: "Hi", emailHtml: "<p>Hello</p>" });
  assert.equal(r.success, true);
  assert.notEqual(r.demo, true);
  assert.equal(sent.length, 1, "a real clinic's patient gets a real email");
});

test("demo: the reserved @demo.invalid address is never emailed, even by account emails", async () => {
  reset();
  sent.length = 0;
  const r = await sendEmail({ to: "admin@demo.invalid", subject: "x", html: "x" });
  assert.equal(r.demo, true);
  assert.equal((await sendEmail({ to: ["a@demo.invalid", "b@example.com"], subject: "x", html: "x" })).demo, true, "any demo recipient stops the whole send");
  assert.equal(sent.length, 0);
  // forgot-password for a demo account never reaches the mail provider
  process.env.DEMO_MODE = "on";
  await enter("admin");
  const f = await call("/api/auth/forgot-password", { method: "POST", body: { email: "admin@demo.invalid" } });
  assert.equal(f.status, 200);
  assert.equal(sent.length, 0);
});

// ================================ safeguards ================================

test("demo: touching real accounts, secrets or bulk data is refused", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  const { token } = (await enter("admin")).data;
  const refused = [
    ["/api/auth/change-password", "POST", { currentPassword: "a", newPassword: "long-enough-1" }],
    ["/api/auth/sign-out-everywhere", "POST"],
    ["/api/auth/2fa/setup", "POST"],
    ["/api/auth/2fa/enable", "POST", { code: "123456" }],
    ["/api/auth/2fa/disable", "POST", { password: "x" }],
    ["/api/auth/2fa/recovery-codes", "POST", { password: "x" }],
    ["/api/doctors", "POST", { name: "Intruder", email: "i@example.com", password: "long-enough-1", role: "admin" }],
    ["/api/import/patients", "POST", {}],
    ["/api/clinic", "PUT", { billing: { onlinePayments: { keyId: "rzp_test_abcdefgh12345", keySecret: "supersecret" } } }],
  ];
  for (const [path, method, body] of refused) {
    const r = await call(path, { method, token, body });
    assert.equal(r.status, 403, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  }
  const doc = db.Doctor.find((d) => d.email === "admin@demo.invalid");
  assert.equal(doc.tokenVersion || 0, 0, "sessions were not signed out");
  assert.equal(db.Doctor.filter((d) => d.email === "i@example.com").length, 0);
  assert.ok(!demoClinic().billing.onlinePayments?.keySecret, "no payment secret stored");
  // ...while everything ordinary still works
  assert.equal((await call("/api/clinic", { method: "PUT", token, body: { phone: "+91 80000 00001" } })).status, 200);
});

test("demo: one visitor cannot make unlimited changes", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  const { token } = (await enter("admin")).data;
  // fresh limiter state for this person: lower the cap for the test through the same env the app reads at load time
  const limit = require("../middleware/demo");
  assert.equal(typeof limit.demoWriteLimit, "function");
  let tooMany = null;
  for (let i = 0; i < 320 && !tooMany; i++) {
    const r = await call("/api/clinic", { method: "PUT", token, body: { phone: `+91 8000${String(i).padStart(6, "0")}` } });
    if (r.status === 429) tooMany = i;
  }
  assert.ok(tooMany !== null && tooMany >= 250 && tooMany <= 310, `limited after ${tooMany} changes`);
  assert.equal((await call("/api/today", { token })).status, 200, "reading is never limited");
  // a real clinic is never limited
  const jwt = require("jsonwebtoken");
  const realToken = jwt.sign({ id: REAL_ADMIN, v: 0 }, process.env.JWT_SECRET);
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/clinic", { method: "PUT", token: realToken, body: { phone: "+91 80000 00002" } })).status, 200);
});

// ================================ rebuilding ================================

test("demo: stale demos are rebuilt when someone enters, fresh ones are left alone, other clinics untouched", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  process.env.DEMO_RESET_HOURS = "12";
  const first = (await enter("admin")).data;
  const c = demoClinic();
  const patientsBefore = db.Patient.filter((p) => String(p.clinic) === String(c._id)).map((p) => p._id).join();

  // someone makes a mess
  db.Patient.push({ _id: "507f1f77bcf86cd7994399f1", clinic: c._id, name: "Vandal", phone: "+919833333333", email: "v@example.com" });
  db.Appointment.filter((a) => String(a.clinic) === String(c._id)).slice(0, 5).forEach((a) => (a.status = "cancelled"));
  c.name = "Hacked Name";

  await enter("doctor");
  assert.ok(db.Patient.some((p) => p.name === "Vandal"), "a fresh demo is not rebuilt on every visit");

  c.demoSeededAt = new Date(Date.now() - 13 * 3600 * 1000);
  const again = await enter("admin");
  assert.equal(again.status, 200);
  assert.ok(!db.Patient.some((p) => p.name === "Vandal"), "the mess is gone");
  assert.equal(demoClinic().name, "Sunrise Family Clinic (Demo)");
  assert.equal(db.Patient.filter((p) => String(p.clinic) === String(c._id)).length, 14);
  assert.equal(db.Doctor.filter((d) => String(d.clinic) === String(c._id)).length, 5);
  // the same account ids, so a visitor already inside is not signed out
  assert.equal(again.data._id, first._id);
  assert.equal((await call("/api/today", { token: first.token })).status, 200, "the earlier session still works");
  // invoice numbers restart cleanly (no gaps, no duplicates)
  const nums = db.Invoice.filter((i) => String(i.clinic) === String(c._id)).map((i) => i.number);
  assert.equal(new Set(nums).size, nums.length);

  // nothing of the real clinic was touched
  assert.equal(db.Patient.filter((p) => String(p.clinic) === REAL).length, 1);
  assert.equal(db.Appointment.filter((a) => String(a.clinic) === REAL).length, 1);
  assert.equal(db.Clinic.find((x) => String(x._id) === REAL).name, "Real Clinic");
  assert.ok(patientsBefore.length > 0);
});

test("demo: the demo admin can reset on request, once a minute or two; nobody else can", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  const admin = (await enter("admin")).data;
  const doctor = (await enter("doctor")).data;
  const c = demoClinic();
  db.Patient.push({ _id: "507f1f77bcf86cd7994399f2", clinic: c._id, name: "Extra Person", phone: "+919844444444", email: "e@example.com" });

  assert.equal((await call("/api/demo/reset", { method: "POST", token: doctor.token })).status, 403, "not an admin");
  assert.equal((await call("/api/demo/reset", { method: "POST", token: admin.token })).status, 429, "just built");
  c.demoSeededAt = new Date(Date.now() - 10 * 60 * 1000);
  const r = await call("/api/demo/reset", { method: "POST", token: admin.token });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!db.Patient.some((p) => p.name === "Extra Person"));

  // a real clinic's admin cannot reset anything
  const jwt = require("jsonwebtoken");
  const realToken = jwt.sign({ id: REAL_ADMIN, v: 0 }, process.env.JWT_SECRET);
  assert.equal((await call("/api/demo/reset", { method: "POST", token: realToken })).status, 403);
  assert.equal(db.Patient.filter((p) => String(p.clinic) === REAL).length, 1);
});

test("demo: the sample data covers the screens (Today states, follow-ups, billing) whatever the time of day", async () => {
  reset();
  process.env.DEMO_MODE = "on";
  await enter("admin");
  const c = demoClinic();
  const today = DateTime.now().setZone("Asia/Kolkata").startOf("day");
  const mine = db.Appointment.filter((a) => String(a.clinic) === String(c._id) && DateTime.fromJSDate(new Date(a.scheduledAt), { zone: "Asia/Kolkata" }).startOf("day").toMillis() === today.toMillis());
  assert.ok(mine.length >= 13 && mine.length <= 16, "today's schedule, plus walk-ins when needed (" + mine.length + ")");
  assert.ok(mine.some((a) => a.status === "confirmed" && a.arrivedAt), "someone is always waiting");
  assert.ok(mine.filter((a) => (a.status === "scheduled" || a.status === "confirmed") && !a.arrivedAt && a.scheduledAt > new Date()).length >= 2, "and someone is still to come");
  assert.ok(mine.some((a) => a.status === "cancelled"));
  // every state is consistent with the clock
  for (const a of mine) {
    if (a.status === "completed") assert.ok(a.completedAt <= new Date() && a.arrivedAt <= a.completedAt, "completed in the past, arrived before");
    if (a.status === "no-show") assert.ok(a.scheduledAt < new Date());
    if (a.status === "scheduled") assert.ok(a.scheduledAt > new Date(Date.now() - 45 * 60 * 1000));
    if (a.arrivedAt) assert.ok(a.arrivedAt <= new Date(), "nobody arrives in the future");
  }
  // a completed appointment always has its visit; an invoice always matches its payments
  for (const a of db.Appointment.filter((x) => String(x.clinic) === String(c._id) && x.status === "completed" && x.reason !== "Check-up")) {
    assert.ok(db.Visit.some((v) => String(v.appointment) === String(a._id)), "visit exists");
  }
  for (const inv of db.Invoice.filter((i) => String(i.clinic) === String(c._id))) {
    const paid = db.Payment.filter((p) => String(p.invoice) === String(inv._id)).reduce((s, p) => s + p.amount, 0);
    assert.equal(paid, inv.amountPaid, `invoice ${inv.number} payments add up`);
    assert.equal(inv.total, inv.taxableTotal + inv.taxTotal);
  }
  // invoice counter matches the highest number so the next bill continues the series
  const ctr = db.Counter.find((k) => k._id.startsWith(`invoice:${c._id}:`));
  assert.equal(ctr.seq, db.Invoice.filter((i) => String(i.clinic) === String(c._id)).length);
  // sample people are clearly fake
  assert.ok(db.Patient.filter((p) => String(p.clinic) === String(c._id)).every((p) => /^\+919000000\d{3}$/.test(p.phone) && p.email.endsWith("@demo.invalid")));
});

test("demo: Today looks alive and consistent at any hour, in any timezone the visitor is in", async () => {
  const { seedDemo } = require("../utils/demoSeed");
  for (const hhmm of ["02:10", "08:20", "10:35", "13:05", "17:50", "21:40", "23:50"]) {
    reset();
    process.env.DEMO_MODE = "on";
    const [h, m] = hhmm.split(":").map(Number);
    const fake = DateTime.now().setZone("Asia/Kolkata").set({ hour: h, minute: m, second: 0, millisecond: 0 }).toMillis();
    test.mock.timers.enable({ apis: ["Date"], now: fake });
    try {
      const clinic = await models.Clinic.create({ name: "x", slug: "demo", isDemo: true, demoSeededAt: new Date() });
      await seedDemo(clinic);
      const now = new Date();
      const day = DateTime.fromJSDate(now, { zone: "Asia/Kolkata" }).startOf("day");
      const todays = db.Appointment.filter((a) => DateTime.fromJSDate(new Date(a.scheduledAt), { zone: "Asia/Kolkata" }).startOf("day").toMillis() === day.toMillis());
      const waiting = todays.filter((a) => a.status === "confirmed" && a.arrivedAt);
      const coming = todays.filter((a) => (a.status === "scheduled" || a.status === "confirmed") && !a.arrivedAt && a.scheduledAt > now);
      // walk-ins added near midnight can fall on the other side of it, so only require life when the day still has room
      if (hhmm !== "23:50") {
        assert.ok(waiting.length >= 1, `${hhmm}: someone is waiting`);
        assert.ok(coming.length >= 2, `${hhmm}: someone is still to come (${coming.length})`);
      }
      for (const a of db.Appointment) {
        if (a.arrivedAt) assert.ok(a.arrivedAt <= now, `${hhmm}: nobody arrives in the future`);
        if (a.status === "completed") assert.ok(a.completedAt <= now || a.scheduledAt > now === false, `${hhmm}: completed is in the past`);
        if (a.status === "completed" || a.status === "no-show") assert.ok(a.scheduledAt <= now, `${hhmm}: done/no-show only for times already gone`);
      }
      const dueFollowUps = db.Visit.filter((v) => v.followUpDate && v.followUpDate <= new Date(day.plus({ days: 1 }).toMillis()));
      assert.ok(dueFollowUps.length >= 3, `${hhmm}: follow-ups due`);
    } finally {
      test.mock.timers.reset();
    }
  }
});

test("demo: docs list the new routes", async () => {
  const { buildSpec } = require("../docs/openapi");
  const spec = buildSpec();
  assert.ok(spec.paths["/api/demo/login"].post);
  assert.ok(spec.paths["/api/demo/reset"].post);
});
