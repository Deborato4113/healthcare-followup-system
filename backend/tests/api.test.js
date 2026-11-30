// API-level tests. Database models are stubbed so no MongoDB is needed.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.WHATSAPP_APP_SECRET = "app-secret";
process.env.WHATSAPP_VERIFY_TOKEN = "verify-me";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { DateTime } = require("luxon");
const { app } = require("../server");
// In-app alerts are written to the database; these tests have no database, so the write is a no-op here
require("../models/Notification").create = async () => null;
require("../models/Notification").exists = async () => null;
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const AuditLog = require("../models/AuditLog");

const CLINIC_ID = "507f1f77bcf86cd7994390c1";
const clinic = {
  _id: CLINIC_ID,
  name: "Test Clinic",
  active: true,
  country: "IN",
  timezone: "Asia/Kolkata",
  currency: "INR",
  defaultCountryCode: "+91",
  settings: {
    slotMinutes: 30,
    reminderHoursBefore: 24,
    followUpDaysAfter: 3,
    noShowGraceHours: 3,
    workingHours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "09:00", end: "17:00" })),
  },
};
const users = {
  admin: { _id: "507f1f77bcf86cd799439011", role: "admin", active: true, clinic: CLINIC_ID, name: "Admin" },
  doctor: { _id: "507f1f77bcf86cd799439013", role: "doctor", active: true, clinic: CLINIC_ID, name: "Doc" },
  staff: { _id: "507f1f77bcf86cd799439012", role: "staff", active: true, clinic: CLINIC_ID, name: "Desk" },
};
const tokenFor = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);

// A Monday and a Sunday far in the future (so "in the past" never interferes)
const MONDAY = DateTime.fromISO("2999-01-01", { zone: clinic.timezone }).startOf("week").plus({ weeks: 1 }).toISODate();
const SUNDAY = DateTime.fromISO(MONDAY).plus({ days: 6 }).toISODate();

let server, base;
const auditEntries = [];

test.before(async () => {
  Doctor.findById = (id) => ({ select: async () => Object.values(users).find((u) => u._id === id) || null });
  Clinic.findById = async () => clinic;
  AuditLog.create = async (entry) => {
    auditEntries.push(entry);
  };
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const call = (path, { method = "GET", token, body, headers = {}, raw } = {}) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });

const ids = { patient: "507f1f77bcf86cd799439021", doctor: "507f1f77bcf86cd799439022" };
const doctorDoc = () => ({
  _id: ids.doctor,
  name: "Dr. House",
  role: "doctor",
  weeklyHours: [],
  slotMinutes: null,
  timeOff: [],
});
const stubBooking = ({ existing = [], doctor = doctorDoc() } = {}) => {
  Patient.findOne = async () => ({ name: "P", phone: "+919876543210", email: "p@x.co", clinic: CLINIC_ID });
  Doctor.findOne = async () => doctor;
  Appointment.find = () => ({ select: async () => existing });
};

test("protected routes need a token", async () => {
  assert.equal((await call("/patients")).status, 401);
  assert.equal((await call("/appointments/today")).status, 401);
  assert.equal((await call("/clinic")).status, 401);
});

test("sign-up is closed once a clinic exists (unless the operator allows it)", async () => {
  Clinic.estimatedDocumentCount = async () => 1;
  Doctor.findOne = async () => null;
  const body = { clinicName: "C", name: "A", email: "a@b.co", password: "longenough" };
  assert.equal((await call("/auth/register", { method: "POST", body })).status, 403);
  const status = await (await call("/auth/setup-status")).json();
  assert.deepEqual(status, { needsSetup: false, signupOpen: false, demo: false });
});

test("first registration creates a clinic and an admin", async () => {
  Clinic.estimatedDocumentCount = async () => 0;
  Doctor.findOne = async () => null;
  let createdClinic, createdDoctor;
  Clinic.create = async (d) => (createdClinic = { _id: CLINIC_ID, settings: clinic.settings, ...d });
  Doctor.create = async (d) => (createdDoctor = { _id: "507f1f77bcf86cd799439099", ...d });

  const res = await call("/auth/register", {
    method: "POST",
    body: { clinicName: "Sunrise Clinic", name: "A", email: "a@b.co", password: "longenough", country: "US", role: "staff" },
  });
  assert.equal(res.status, 201);
  assert.equal(createdDoctor.role, "admin");
  assert.equal(createdDoctor.clinic, CLINIC_ID);
  assert.equal(createdClinic.timezone, "America/New_York"); // from the chosen country
  assert.equal(createdClinic.currency, "USD");
  const body = await res.json();
  assert.ok(body.token);
  assert.equal(body.clinic.name, "Sunrise Clinic");
});

test("registration validates input and timezone", async () => {
  Clinic.estimatedDocumentCount = async () => 0;
  const ok = { clinicName: "C", name: "A", email: "a@b.co", password: "longenough" };
  assert.equal((await call("/auth/register", { method: "POST", body: { ...ok, password: "short" } })).status, 400);
  assert.equal((await call("/auth/register", { method: "POST", body: { ...ok, clinicName: "" } })).status, 400);
  assert.equal((await call("/auth/register", { method: "POST", body: { ...ok, timezone: "Mars/Base" } })).status, 400);
});

test("login rejects operator-injection payloads and bad JSON", async () => {
  assert.equal((await call("/auth/login", { method: "POST", body: { email: { $gt: "" }, password: "x" } })).status, 400);
  assert.equal((await call("/auth/login", { method: "POST", raw: "{bad" })).status, 400);
});

test("/auth/me returns the account with its clinic", async () => {
  const res = await call("/auth/me", { token: tokenFor(users.doctor) });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.role, "doctor");
  assert.equal(body.clinic.timezone, "Asia/Kolkata");
});

test("role restrictions", async () => {
  const staff = tokenFor(users.staff);
  const doctor = tokenFor(users.doctor);
  assert.equal((await call("/doctors", { method: "POST", token: staff, body: {} })).status, 403);
  assert.equal((await call("/patients/507f1f77bcf86cd799439011", { method: "DELETE", token: staff })).status, 403);
  assert.equal((await call("/doctors/507f1f77bcf86cd799439011/deactivate", { method: "PATCH", token: staff })).status, 403);
  assert.equal((await call("/clinic", { method: "PUT", token: doctor, body: { name: "X" } })).status, 403);
  assert.equal((await call("/audit", { token: doctor })).status, 403);
  // clinical records are closed to front-desk staff
  assert.equal((await call("/visits/start", { method: "POST", token: staff, body: {} })).status, 403);
  assert.equal((await call("/visits/507f1f77bcf86cd799439011", { token: staff })).status, 403);
});

test("a doctor can only edit their own schedule", async () => {
  const res = await call(`/doctors/${users.admin._id}/schedule`, {
    method: "PUT",
    token: tokenFor(users.doctor),
    body: { weeklyHours: [] },
  });
  assert.equal(res.status, 403);
});

test("schedule input is validated", async () => {
  const t = tokenFor(users.admin);
  Doctor.findOne = async () => ({ ...doctorDoc(), save: async () => {}, toObject: () => ({}) });
  const bad = await call(`/doctors/${ids.doctor}/schedule`, {
    method: "PUT",
    token: t,
    body: { weeklyHours: [{ day: 1, start: "18:00", end: "09:00" }] },
  });
  assert.equal(bad.status, 400);
  const badSlot = await call(`/doctors/${ids.doctor}/schedule`, { method: "PUT", token: t, body: { slotMinutes: 2 } });
  assert.equal(badSlot.status, 400);
});

test("every query is scoped to the signed-in user's clinic", async () => {
  const t = tokenFor(users.doctor);
  const seen = [];

  Patient.findOne = async (filter) => {
    seen.push(["patient.findOne", filter]);
    return null;
  };
  await call("/patients/507f1f77bcf86cd799439055/profile", { token: t });

  Patient.find = (filter) => {
    seen.push(["patient.find", filter]);
    return { sort: () => ({ limit: async () => [] }) };
  };
  await call("/patients?search=ann", { token: t });

  Appointment.find = (filter) => {
    seen.push(["appointment.find", filter]);
    const chain = { populate: () => chain, sort: () => chain, limit: async () => [] };
    return chain;
  };
  await call("/appointments?status=scheduled", { token: t });
  await call("/appointments/today", { token: t });

  Doctor.find = (filter) => {
    seen.push(["doctor.find", filter]);
    return { select: () => ({ sort: async () => [] }) };
  };
  await call("/doctors", { token: t });

  assert.equal(seen.length, 5);
  for (const [name, filter] of seen) {
    assert.equal(String(filter.clinic), CLINIC_ID, `${name} must filter by clinic`);
  }
});

test("patient input: only whitelisted fields, phone normalised with the clinic's code", async () => {
  let created;
  Patient.create = async (d) => (created = d);
  const res = await call("/patients", {
    method: "POST",
    token: tokenFor(users.staff),
    body: {
      name: "Ann",
      phone: "98765 43210",
      email: "ann@x.co",
      allergies: ["Penicillin", " "],
      clinic: "507f1f77bcf86cd799439999",
      role: "admin",
    },
  });
  assert.equal(res.status, 201);
  assert.equal(created.phone, "+919876543210");
  assert.deepEqual(created.allergies, ["Penicillin"]);
  assert.equal(String(created.clinic), CLINIC_ID); // client-supplied clinic is ignored
  assert.equal(created.role, undefined);

  const bad = await call("/patients", { method: "POST", token: tokenFor(users.staff), body: { name: "A", allergies: "x" } });
  assert.equal(bad.status, 400);
});

test("bad ids and filters give 400", async () => {
  const t = tokenFor(users.admin);
  assert.equal((await call("/patients/not-an-id", { token: t })).status, 400);
  assert.equal((await call("/appointments/not-an-id/reschedule", { method: "PATCH", token: t, body: {} })).status, 400);
  assert.equal((await call("/appointments?status=bogus", { token: t })).status, 400);
  assert.equal((await call("/appointments?from=garbage", { token: t })).status, 400);
  assert.equal((await call("/appointments/analytics/no-show-rate?from=garbage", { token: t })).status, 400);
  assert.equal((await call("/audit?user=nope", { token: t })).status, 400);
});

test("booking: working hours, past, time off and double-booking are enforced", async () => {
  const t = tokenFor(users.staff);
  const book = (scheduledAt) =>
    call("/appointments", { method: "POST", token: t, body: { ...ids, scheduledAt } });

  stubBooking();
  assert.equal((await book("nope")).status, 400);
  assert.equal((await book("2020-01-01T10:00")).status, 400); // past
  const early = await book(`${MONDAY}T07:00`);
  assert.equal(early.status, 400);
  assert.match((await early.json()).message, /working hours/);
  assert.equal((await book(`${SUNDAY}T10:00`)).status, 400); // clinic closed on Sunday

  // existing booking 10:00-10:30
  const at = (hhmm) => DateTime.fromISO(`${MONDAY}T${hhmm}`, { zone: clinic.timezone }).toJSDate();
  stubBooking({ existing: [{ scheduledAt: at("10:00"), durationMinutes: 30 }] });
  assert.equal((await book(`${MONDAY}T10:00`)).status, 409);
  assert.equal((await book(`${MONDAY}T10:15`)).status, 409);

  // doctor on leave 12:00-14:00
  stubBooking({ doctor: { ...doctorDoc(), timeOff: [{ from: at("12:00"), to: at("14:00") }] } });
  assert.equal((await book(`${MONDAY}T12:30`)).status, 409);

  // staff accounts cannot be booked
  stubBooking({ doctor: { ...doctorDoc(), role: "staff" } });
  assert.equal((await book(`${MONDAY}T10:00`)).status, 400);
});

test("a valid booking is created with the clinic and duration, and audited", async () => {
  stubBooking();
  let created;
  Appointment.create = async (d) => (created = { _id: "507f1f77bcf86cd799439077", ...d });
  Appointment.findById = () => ({ populate: () => ({ populate: async () => ({ _id: created._id, status: "scheduled" }) }) });

  const before = auditEntries.length;
  const res = await call("/appointments", {
    method: "POST",
    token: tokenFor(users.staff),
    body: { ...ids, scheduledAt: `${MONDAY}T10:00` },
  });
  assert.equal(res.status, 201);
  assert.equal(String(created.clinic), CLINIC_ID);
  assert.equal(created.durationMinutes, 30); // clinic slot length
  assert.equal(created.scheduledAt.toISOString(), DateTime.fromISO(`${MONDAY}T10:00`, { zone: "Asia/Kolkata" }).toUTC().toISO());
  assert.ok(auditEntries.length > before);
  assert.ok(auditEntries.some((e) => e.entity === "appointment" && e.action === "create" && e.clinic === CLINIC_ID));
});

test("rescheduling rules", async () => {
  const t = tokenFor(users.staff);
  const url = "/appointments/507f1f77bcf86cd799439031/reschedule";

  Appointment.findOne = async () => ({ status: "completed" });
  assert.equal((await call(url, { method: "PATCH", token: t, body: { scheduledAt: `${MONDAY}T11:00` } })).status, 400);

  Appointment.findOne = async () => null;
  assert.equal((await call(url, { method: "PATCH", token: t, body: { scheduledAt: `${MONDAY}T11:00` } })).status, 404);

  Appointment.findOne = async () => ({ status: "scheduled", doctor: ids.doctor, patient: ids.patient });
  assert.equal((await call(url, { method: "PATCH", token: t, body: { scheduledAt: "nope" } })).status, 400);
});

test("status transitions are enforced", async () => {
  const t = tokenFor(users.admin);
  Appointment.findOne = async () => ({ status: "completed" });
  const res = await call("/appointments/507f1f77bcf86cd799439031/status", { method: "PATCH", token: t, body: { status: "cancelled" } });
  assert.equal(res.status, 400);
});

test("availability endpoint marks booked and past slots", async () => {
  const at = (hhmm) => DateTime.fromISO(`${MONDAY}T${hhmm}`, { zone: clinic.timezone }).toJSDate();
  Doctor.findOne = async () => doctorDoc();
  Appointment.find = () => ({ select: async () => [{ scheduledAt: at("09:30"), durationMinutes: 30 }] });

  const res = await call(`/doctors/${ids.doctor}/availability?date=${MONDAY}`, { token: tokenFor(users.staff) });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.slots.length, 16);
  assert.equal(body.slots[1].reason, "booked");
  assert.equal(body.slots[0].available, true);
  assert.equal(body.slotMinutes, 30);

  assert.equal((await call(`/doctors/${ids.doctor}/availability?date=garbage`, { token: tokenFor(users.staff) })).status, 400);
});

test("no-show rate uses resolved appointments only and is clinic-scoped", async () => {
  let pipeline;
  Appointment.aggregate = async (p) => {
    pipeline = p;
    return [
      { _id: "completed", count: 8 },
      { _id: "no-show", count: 2 },
      { _id: "scheduled", count: 40 },
      { _id: "cancelled", count: 10 },
    ];
  };
  const res = await call("/appointments/analytics/no-show-rate", { token: tokenFor(users.admin) });
  const body = await res.json();
  assert.equal(body.noShowRatePercent, "20.0");
  assert.equal(body.resolved, 10);
  assert.equal(body.total, 60);
  assert.equal(String(pipeline[0].$match.clinic), CLINIC_ID);
});

test("clinic settings are validated", async () => {
  const t = tokenFor(users.admin);
  const put = (body) => call("/clinic", { method: "PUT", token: t, body });
  assert.equal((await put({ timezone: "Mars/Base" })).status, 400);
  assert.equal((await put({ currency: "RUPEES" })).status, 400);
  assert.equal((await put({ defaultCountryCode: "91" })).status, 400);
  assert.equal((await put({ settings: { slotMinutes: 7.5 } })).status, 400);
  assert.equal((await put({ settings: { workingHours: [{ day: 9, start: "09:00", end: "10:00" }] } })).status, 400);
});

test("audit log filters", async () => {
  let seen;
  AuditLog.find = (f) => {
    seen = f;
    return { sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
  };
  AuditLog.countDocuments = async () => 0;
  const res = await call("/audit?entity=patient&action=view", { token: tokenFor(users.admin) });
  assert.equal(res.status, 200);
  assert.equal(String(seen.clinic), CLINIC_ID);
  assert.equal(seen.entity, "patient");
});

test("webhook verification handshake", async () => {
  assert.equal((await call("/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status, 403);
  const ok = await call("/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345");
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "12345");
});

test("webhook rejects unsigned / badly signed POSTs and accepts valid ones", async () => {
  const payload = JSON.stringify({ entry: [] });
  assert.equal((await call("/webhooks/whatsapp", { method: "POST", raw: payload })).status, 401);
  assert.equal((await call("/webhooks/whatsapp", { method: "POST", raw: payload, headers: { "x-hub-signature-256": "sha256=deadbeef" } })).status, 401);
  const sig = "sha256=" + crypto.createHmac("sha256", "app-secret").update(payload).digest("hex");
  assert.equal((await call("/webhooks/whatsapp", { method: "POST", raw: payload, headers: { "x-hub-signature-256": sig } })).status, 200);
});

test("Phase 2 clinic settings: booking page address, public booking and language", async () => {
  const t = tokenFor(users.admin);
  const put = (body) => call("/clinic", { method: "PUT", token: t, body });
  const saved = { publicBooking: clinic.publicBooking, save: clinic.save, slug: clinic.slug, defaultLanguage: clinic.settings.defaultLanguage };
  clinic.publicBooking = { enabled: false, maxDaysAhead: 30, minNoticeHours: 2, notice: "" };
  clinic.save = async () => {};
  try {
    assert.equal((await put({ slug: "A!" })).status, 400);
    assert.equal((await put({ slug: "ab" })).status, 400);
    assert.equal((await put({ publicBooking: { enabled: "yes" } })).status, 400);
    assert.equal((await put({ publicBooking: { maxDaysAhead: 2.5 } })).status, 400);
    assert.equal((await put({ settings: { defaultLanguage: "fr" } })).status, 400);
    assert.equal((await put({ settings: { feedbackEnabled: "no" } })).status, 400);

    // online booking cannot be switched on without a page address
    clinic.slug = undefined;
    assert.equal((await put({ publicBooking: { enabled: true } })).status, 400);

    const ok = await put({ slug: " Sunrise-Clinic ", publicBooking: { enabled: true, notice: "Hello" }, settings: { defaultLanguage: "hi" } });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.slug, "sunrise-clinic");
    assert.equal(body.publicBooking.enabled, true);
    assert.equal(body.settings.defaultLanguage, "hi");
  } finally {
    clinic.publicBooking = saved.publicBooking;
    clinic.save = saved.save;
    clinic.slug = saved.slug;
    clinic.settings.defaultLanguage = saved.defaultLanguage;
  }
});

test("repeating appointments: validated, books what is free, reports what is not", async () => {
  const t = tokenFor(users.staff);
  stubBooking();
  const created = [];
  Appointment.create = async (d) => (created.push(d), { _id: "507f1f77bcf86cd7994390" + String(10 + created.length), ...d });
  Appointment.findById = () => ({ populate: () => ({ populate: async () => ({ _id: "x", toObject() { return { _id: "x" }; } }) }) });
  const book = (repeat) => call("/appointments", { method: "POST", token: t, body: { ...ids, scheduledAt: `${MONDAY}T10:00`, repeat } });

  assert.equal((await book({ everyDays: 0, times: 2 })).status, 400);
  assert.equal((await book({ everyDays: 7, times: 13 })).status, 400);
  assert.equal((await book({ everyDays: 7 })).status, 400);
  assert.equal(created.length, 0);

  // every 7 days x 3 more: all Mondays, so all fine
  const res = await book({ everyDays: 7, times: 3 });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.seriesResult.created, 4);
  assert.equal(body.seriesResult.skipped.length, 0);
  assert.equal(created.length, 4);
  assert.equal(new Set(created.map((c) => String(c.series))).size, 1); // one shared series id
  assert.equal(created[0].source, "staff");
  assert.equal(created[1].source, "recurring");
  // same local time on each date
  const hhmm = (d) => DateTime.fromJSDate(d, { zone: "Asia/Kolkata" }).toFormat("HH:mm");
  assert.ok(created.every((c) => hhmm(c.scheduledAt) === "10:00"));

  // every 6 days: the 2nd falls on a Sunday (closed) and is skipped with a reason
  created.length = 0;
  const res2 = await book({ everyDays: 6, times: 1 });
  const body2 = await res2.json();
  assert.equal(body2.seriesResult.created, 1);
  assert.equal(body2.seriesResult.skipped.length, 1);
  assert.match(body2.seriesResult.skipped[0].reason, /working hours/);
});

test("staff can record that a patient opted out of messages", async () => {
  const t = tokenFor(users.staff);
  let update;
  Patient.findOneAndUpdate = async (f, u) => ((update = u), { _id: "p", name: "P" });
  const put = (body) => call("/patients/507f1f77bcf86cd799439021", { method: "PUT", token: t, body });

  assert.equal((await put({ messagingOptOut: "yes" })).status, 400);
  assert.equal((await put({ language: "fr" })).status, 400);
  assert.equal((await put({ messagingOptOut: true, language: "hi" })).status, 200);
  assert.equal(update.messagingOptOut, true);
  assert.equal(update.optedOutVia, "staff");
  assert.equal(update.language, "hi");
  assert.ok(update.optedOutAt instanceof Date);
  await put({ messagingOptOut: false });
  assert.equal(update.messagingOptOut, false);
  assert.equal(update.optedOutAt, null);
});
