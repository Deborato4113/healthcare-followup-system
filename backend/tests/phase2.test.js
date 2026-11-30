// Phase 2 tests: messages (en/hi), command parsing, consent, public booking, feedback, waiting list, WhatsApp replies.
// Database models and the WhatsApp API are stubbed, so no MongoDB or network is needed.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.WHATSAPP_APP_SECRET = "app-secret";
process.env.WHATSAPP_TOKEN = "t";
process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
process.env.PUBLIC_WRITE_LIMIT = "1000";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { DateTime } = require("luxon");
const { app } = require("../server");
// In-app alerts are written to the database; these tests have no database, so the write is a no-op here
require("../models/Notification").create = async () => null;
require("../models/Notification").exists = async () => null;
const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Waitlist = require("../models/Waitlist");
const Feedback = require("../models/Feedback");
const MessageLog = require("../models/MessageLog");
const { parseCommand } = require("../utils/commands");
const { build, compose, LANGUAGES } = require("../utils/messages");
const { notifyPatient } = require("../utils/notify");

const CLINIC_ID = "507f1f77bcf86cd7994390c1";
const DOCTOR_ID = "507f1f77bcf86cd799439022";
const baseClinic = () => ({
  _id: CLINIC_ID,
  name: "Test Clinic",
  slug: "test-clinic",
  active: true,
  country: "IN",
  timezone: "Asia/Kolkata",
  defaultCountryCode: "+91",
  phone: "+911234567890",
  publicBooking: { enabled: true, maxDaysAhead: 30, minNoticeHours: 2, notice: "" },
  settings: {
    slotMinutes: 30,
    defaultLanguage: "en",
    workingHours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "09:00", end: "17:00" })),
  },
});
const doctor = () => ({ _id: DOCTOR_ID, name: "Dr. House", role: "doctor", weeklyHours: [], slotMinutes: null, timeOff: [] });

// Next Monday at least a few days away (inside the 30-day booking window)
const NEXT_MONDAY = DateTime.now().setZone("Asia/Kolkata").plus({ days: 8 }).startOf("week").plus({ weeks: 0 });
const monday = (NEXT_MONDAY < DateTime.now().plus({ days: 3 }) ? NEXT_MONDAY.plus({ weeks: 1 }) : NEXT_MONDAY).toISODate();

let server, base;
test.before(async () => {
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const realFetch = global.fetch;
const call = (path, { method = "GET", body, headers = {}, raw } = {}) =>
  realFetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });

// ---- Messages and commands -------------------------------------------------------------

test("every message type exists in English and Hindi and fills in its variables", () => {
  const vars = { name: "Asha", doctor: "Dr. House", clinic: "Test Clinic", when: "5 Jan, 10:00 am", oldWhen: "4 Jan", link: "https://x.test/f", minutes: 120, phone: "+91123" };
  const types = ["booking", "reminder", "rescheduled", "followup", "feedback", "waitlistOffer", "ackConfirmed", "ackCancelled", "optOut", "optIn", "help", "reschedule", "offerAccepted", "offerDeclined", "offerTaken", "unsubscribeFooter"];
  for (const lang of LANGUAGES) {
    for (const type of types) {
      const m = build(type, lang, vars);
      assert.ok(m.text.length > 5, `${lang}/${type}`);
      assert.ok(!/undefined|NaN|\[object/.test(m.text), `${lang}/${type} has a blank variable: ${m.text}`);
    }
  }
  assert.match(build("booking", "hi", vars).text, /[ऀ-ॿ]/); // Devanagari
  assert.match(build("booking", "en", vars).text, /^Hi Asha/);
  assert.match(build("booking", "fr", vars).text, /^Hi Asha/); // unknown language falls back to English
  // email text of a reminder does not tell people to reply
  assert.doesNotMatch(build("reminder", "en", vars).emailText, /Reply CONFIRM/);
  assert.match(build("reminder", "en", vars).text, /Reply CONFIRM/);
});

test("compose uses the patient's language and escapes html", () => {
  const m = compose("booking", { name: "<b>Asha</b>", language: "hi" }, { clinic: "C & Co", doctor: "Dr. X", when: "आज" });
  assert.match(m.textMessage, /नमस्ते/);
  assert.ok(!m.emailHtml.includes("<b>"));
  assert.ok(m.emailHtml.includes("&amp;"));
});

test("patient replies are understood in English and Hindi", () => {
  const cases = {
    STOP: "stop", "stop reminders": "stop", "रोकें": "stop", unsubscribe: "stop",
    start: "start", "शुरू": "start",
    Confirm: "confirm", "पुष्टि": "confirm", "please cancel": "cancel", "रद्द करें": "cancel",
    yes: "yes", Haan: "yes", "हाँ": "yes", no: "no", nahi: "no", "नहीं": "no",
    reschedule: "reschedule", help: "help",
    "please do not stop sending reminders": null, "cancel and confirm?": null, unconfirmed: null, hello: null, "": null,
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(parseCommand(text), expected, JSON.stringify(text));
});

// ---- Consent ---------------------------------------------------------------------------

test("opted-out patients get no automated messages (and the skip is logged)", async () => {
  const logs = [];
  const original = MessageLog.create;
  MessageLog.create = async (d) => logs.push(d);
  let fetched = 0;
  global.fetch = async (...a) => (a[0].includes("graph.facebook") ? (fetched++, { ok: true, json: async () => ({}) }) : realFetch(...a));
  try {
    const patient = { _id: "p1", clinic: CLINIC_ID, name: "A", phone: "+919876543210", email: "a@x.co", preferredChannel: "whatsapp", messagingOptOut: true };
    const r = await notifyPatient({ patient, type: "reminder_24h", textMessage: "hi" });
    assert.equal(r.success, true);
    assert.equal(r.skipped, "opted-out");
    assert.equal(fetched, 0);
    assert.equal(logs[0].status, "skipped");

    const r2 = await notifyPatient({ patient: { ...patient, messagingOptOut: false }, type: "reminder_24h", textMessage: "hi" });
    assert.equal(r2.channel, "whatsapp");
    assert.equal(fetched, 1);
  } finally {
    MessageLog.create = original;
    global.fetch = realFetch;
  }
});

// ---- Public booking --------------------------------------------------------------------

function stubPublic({ clinic = baseClinic(), existingPatient = null, active = 0, doc = doctor() } = {}) {
  const state = { patientsCreated: [], appointments: [], messages: [] };
  Clinic.findOne = async (q) => (q.slug === clinic.slug ? clinic : null);
  Clinic.findById = async () => clinic;
  Doctor.findOne = async () => doc;
  Doctor.find = () => ({ select: () => ({ sort: async () => [doc] }) });
  Patient.findOne = async () => existingPatient;
  Patient.create = async (d) => (state.patientsCreated.push(d), { _id: "507f1f77bcf86cd799439050", ...d });
  Appointment.find = () => ({ select: async () => [] });
  Appointment.countDocuments = async () => active;
  Appointment.create = async (d) => (state.appointments.push(d), { _id: "507f1f77bcf86cd799439077", ...d });
  MessageLog.create = async (d) => state.messages.push(d);
  global.fetch = async (url, opts) => (String(url).includes("graph.facebook") ? { ok: true, json: async () => ({}) } : realFetch(url, opts));
  return state;
}

const visitor = (extra = {}) => ({
  doctor: DOCTOR_ID,
  scheduledAt: `${monday}T10:00`,
  name: "Asha Rao",
  phone: "98765 43210",
  email: "asha@example.com",
  consent: true,
  ...extra,
});

test("public page only exists when online booking is on, and exposes no staff data", async () => {
  stubPublic({ clinic: { ...baseClinic(), publicBooking: { enabled: false } } });
  assert.equal((await call("/public/clinics/test-clinic")).status, 404);
  assert.equal((await call("/public/clinics/nope")).status, 404);

  stubPublic();
  const res = await call("/public/clinics/test-clinic");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.name, "Test Clinic");
  for (const key of Object.keys(body.doctors[0])) assert.ok(["_id", "name", "specialization"].includes(key), `leaked field ${key}`);
  assert.equal(body.doctors.length, 1);
});

test("public booking validates input and the booking window", async () => {
  stubPublic();
  const book = (b) => call("/public/clinics/test-clinic/book", { method: "POST", body: b });

  assert.equal((await book(visitor({ consent: false }))).status, 400);
  assert.equal((await book(visitor({ consent: "yes" }))).status, 400);
  assert.equal((await book(visitor({ name: "A" }))).status, 400);
  assert.equal((await book(visitor({ email: "nope" }))).status, 400);
  assert.equal((await book(visitor({ phone: "12" }))).status, 400);
  assert.equal((await book(visitor({ doctor: "bad" }))).status, 400);
  assert.equal((await book(visitor({ scheduledAt: "2020-01-01T10:00" }))).status, 400); // past / short notice
  const far = DateTime.now().setZone("Asia/Kolkata").plus({ days: 90 }).toISODate();
  assert.equal((await book(visitor({ scheduledAt: `${far}T10:00` }))).status, 400);
  assert.equal((await book(visitor({ scheduledAt: `${monday}T07:00` }))).status, 400); // outside working hours
});

test("public booking creates a patient with consent and the appointment as 'public'", async () => {
  const state = stubPublic();
  const res = await call("/public/clinics/test-clinic/book", { method: "POST", body: visitor({ language: "hi" }) });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.appointment.clinic, "Test Clinic");
  assert.equal(body.appointment.doctor, "Dr. House");
  assert.equal(state.patientsCreated.length, 1);
  assert.equal(state.patientsCreated[0].phone, "+919876543210");
  assert.equal(state.patientsCreated[0].language, "hi");
  assert.ok(state.patientsCreated[0].consentGivenAt instanceof Date);
  assert.equal(state.appointments[0].source, "public");
  assert.equal(String(state.appointments[0].clinic), CLINIC_ID);
  assert.ok(!JSON.stringify(body).includes("507f1f77bcf86cd799439050")); // no internal ids leak
});

test("public booking never edits an existing patient, and honeypot / caps are enforced", async () => {
  const existing = { _id: "507f1f77bcf86cd799439051", clinic: CLINIC_ID, name: "Real Name", phone: "+919876543210", email: "real@x.co", language: "en" };
  let state = stubPublic({ existingPatient: existing });
  const res = await call("/public/clinics/test-clinic/book", { method: "POST", body: visitor({ name: "Someone Else", email: "evil@x.co" }) });
  assert.equal(res.status, 201);
  assert.equal(state.patientsCreated.length, 0);
  assert.equal(existing.name, "Real Name");
  assert.equal(existing.email, "real@x.co");

  state = stubPublic();
  const bot = await call("/public/clinics/test-clinic/book", { method: "POST", body: visitor({ website: "http://spam" }) });
  assert.equal(bot.status, 201); // looks like success…
  assert.equal(state.appointments.length, 0); // …but nothing was booked

  stubPublic({ active: 3 });
  assert.equal((await call("/public/clinics/test-clinic/book", { method: "POST", body: visitor() })).status, 429);
});

test("public availability hides slots inside the minimum-notice window", async () => {
  stubPublic();
  const res = await call(`/public/clinics/test-clinic/availability?doctor=${DOCTOR_ID}&date=${monday}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.slots.length > 0);
  assert.deepEqual(Object.keys(body.slots[0]).sort(), ["available", "start"]); // no reasons / booking details
  assert.equal((await call(`/public/clinics/test-clinic/availability?doctor=bad&date=${monday}`)).status, 400);
});

// ---- Waiting list (public) -------------------------------------------------------------

test("joining the waiting list from the public page", async () => {
  stubPublic();
  const created = [];
  Waitlist.countDocuments = async () => 0;
  Waitlist.create = async (d) => (created.push(d), d);
  const join = (b) => call("/public/clinics/test-clinic/waitlist", { method: "POST", body: { name: "Asha Rao", phone: "9876543210", email: "a@x.co", consent: true, ...b } });

  assert.equal((await join({ from: monday })).status, 400);
  assert.equal((await join({ from: monday, to: "2001-01-01" })).status, 400);
  assert.equal((await join({ from: monday, to: monday, consent: false })).status, 400);
  const ok = await join({ from: monday, to: monday, doctor: DOCTOR_ID });
  assert.equal(ok.status, 201);
  assert.equal(created[0].source, "public");
  assert.equal(created[0].fromDate, monday);

  Waitlist.countDocuments = async () => 3;
  assert.equal((await join({ from: monday, to: monday })).status, 429);
});

// ---- Feedback --------------------------------------------------------------------------

test("feedback link: valid token required, rating validated, one rating per visit", async () => {
  const token = "a".repeat(36);
  const appt = { _id: "507f1f77bcf86cd799439060", clinic: CLINIC_ID, scheduledAt: new Date(), doctor: { _id: DOCTOR_ID, name: "Dr. House" }, patient: { _id: "507f1f77bcf86cd799439050", name: "Asha", language: "en" } };
  Clinic.findById = async () => baseClinic();
  Appointment.findOne = (q) => ({ populate: () => ({ populate: async () => (q.feedbackToken === token ? appt : null) }) });
  let saved = null;
  Feedback.exists = async () => Boolean(saved);
  Feedback.create = async (d) => {
    if (saved) throw Object.assign(new Error("dup"), { code: 11000 });
    saved = d;
    return d;
  };

  assert.equal((await call("/public/feedback/not-a-token")).status, 404);
  assert.equal((await call(`/public/feedback/${"b".repeat(36)}`)).status, 404);
  const form = await (await call(`/public/feedback/${token}`)).json();
  assert.equal(form.doctor, "Dr. House");
  assert.equal(form.alreadySubmitted, false);
  assert.ok(!("phone" in form) && !("email" in form));

  const rate = (b) => call(`/public/feedback/${token}`, { method: "POST", body: b });
  assert.equal((await rate({ rating: 0 })).status, 400);
  assert.equal((await rate({ rating: 6 })).status, 400);
  assert.equal((await rate({ rating: "5" })).status, 400);
  assert.equal((await rate({ rating: 5, comment: "x".repeat(1001) })).status, 400);
  assert.equal((await rate({ rating: 5, comment: " Great " })).status, 201);
  assert.equal(saved.rating, 5);
  assert.equal(saved.comment, "Great");
  assert.equal((await rate({ rating: 4 })).status, 409);
});

// ---- Unsubscribe -----------------------------------------------------------------------

test("email unsubscribe link opts the patient out", async () => {
  const token = "c".repeat(32);
  const patient = { clinic: CLINIC_ID, messagingOptOut: false, language: "en", save: async function () { this.saved = true; } };
  Patient.findOne = async (q) => (q.unsubscribeToken === token ? patient : null);
  Clinic.findById = async () => baseClinic();

  assert.equal((await call("/public/unsubscribe/zzz")).status, 404);
  assert.equal((await call(`/public/unsubscribe/${"d".repeat(32)}`)).status, 404);
  assert.equal((await (await call(`/public/unsubscribe/${token}`)).json()).unsubscribed, false);
  assert.equal((await call(`/public/unsubscribe/${token}`, { method: "POST" })).status, 200);
  assert.equal(patient.messagingOptOut, true);
  assert.equal(patient.optedOutVia, "link");
  assert.ok(patient.saved);
});

// ---- WhatsApp replies ------------------------------------------------------------------

function signed(text, from = "919876543210") {
  const payload = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, type: "text", text: { body: text } }] } }] }] });
  const sig = "sha256=" + crypto.createHmac("sha256", "app-secret").update(payload).digest("hex");
  return { raw: payload, headers: { "x-hub-signature-256": sig } };
}
const settle = () => new Promise((r) => setTimeout(r, 60));

function stubWebhook({ appointment = null, offer = null, patient = {} } = {}) {
  const p = { _id: "507f1f77bcf86cd799439050", clinic: CLINIC_ID, name: "Asha", phone: "+919876543210", email: "a@x.co", language: "en", messagingOptOut: false, ...patient };
  const state = { sent: [], updates: [], logs: [], patient: p };
  Patient.find = async () => [p];
  Patient.updateMany = async (f, u) => (state.updates.push({ f, u }), {});
  Appointment.findOne = () => ({ sort: async () => appointment });
  Waitlist.findOne = () => ({ sort: async () => offer });
  Clinic.findById = async () => baseClinic();
  MessageLog.create = async (d) => state.logs.push(d);
  global.fetch = async (url, opts) => {
    if (String(url).includes("graph.facebook")) {
      state.sent.push(JSON.parse(opts.body).text?.body);
      return { ok: true, json: async () => ({}) };
    }
    return realFetch(url, opts);
  };
  return state;
}

test("STOP opts the number out everywhere and START opts it back in, in the patient's language", async () => {
  let state = stubWebhook({ patient: { language: "hi" } });
  assert.equal((await call("/webhooks/whatsapp", { method: "POST", ...signed("STOP") })).status, 200);
  await settle();
  assert.equal(state.updates[0].f.phone, "+919876543210");
  assert.equal(state.updates[0].u.$set.messagingOptOut, true);
  assert.equal(state.updates[0].u.$set.optedOutVia, "whatsapp");
  assert.match(state.sent[0], /[ऀ-ॿ]/); // Hindi confirmation

  state = stubWebhook();
  await call("/webhooks/whatsapp", { method: "POST", ...signed("start") });
  await settle();
  assert.equal(state.updates[0].u.$set.messagingOptOut, false);
  assert.match(state.sent[0], /receive messages/);
});

test("CONFIRM / CANCEL update the appointment; opted-out patients only get STOP/START answers", async () => {
  const mkAppt = () => ({ _id: "a1", patient: "507f1f77bcf86cd799439050", doctor: DOCTOR_ID, scheduledAt: new Date(Date.now() + 86400e3), status: "scheduled", save: async function () { this.saved = true; } });

  let appt = mkAppt();
  let state = stubWebhook({ appointment: appt });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("Confirm") });
  await settle();
  assert.equal(appt.status, "confirmed");
  assert.match(state.sent[0], /confirmed/);

  appt = mkAppt();
  state = stubWebhook({ appointment: appt });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("रद्द करें") });
  await settle();
  assert.equal(appt.status, "cancelled");

  appt = mkAppt();
  state = stubWebhook({ appointment: appt, patient: { messagingOptOut: true } });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("confirm") });
  await settle();
  assert.equal(appt.status, "scheduled"); // ignored
  assert.equal(state.sent.length, 0);
});

test("YES on a waiting-list offer books the slot; NO declines; unrelated YES confirms the appointment", async () => {
  const start = DateTime.fromISO(`${monday}T10:00`, { zone: "Asia/Kolkata" }).toJSDate();
  const mkOffer = () => ({
    _id: "w1", patient: "507f1f77bcf86cd799439050", status: "offered",
    offer: { doctor: DOCTOR_ID, start, durationMinutes: 30, expiresAt: new Date(Date.now() + 3600e3) },
    save: async function () { this.saved = true; },
  });

  // YES -> booked
  let offer = mkOffer();
  let state = stubWebhook({ offer });
  Doctor.findOne = async () => doctor();
  Appointment.find = () => ({ select: async () => [] });
  const created = [];
  Appointment.create = async (d) => (created.push(d), { _id: "507f1f77bcf86cd799439088", ...d });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("YES") });
  await settle();
  assert.equal(created.length, 1);
  assert.equal(created[0].source, "waitlist");
  assert.equal(offer.status, "booked");
  assert.ok(state.sent.some((m) => /slot is booked/.test(m)));

  // slot taken meanwhile -> told so, stays on the list
  offer = mkOffer();
  state = stubWebhook({ offer });
  Appointment.find = () => ({ select: async () => [{ scheduledAt: start, durationMinutes: 30 }] });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("yes") });
  await settle();
  assert.equal(offer.status, "waiting");
  assert.ok(state.sent.some((m) => /no longer available/.test(m)));

  // NO -> declined
  offer = mkOffer();
  state = stubWebhook({ offer });
  Waitlist.find = () => ({ sort: () => ({ limit: () => ({ populate: async () => [] }) }) });
  Waitlist.findOne = (() => { let n = 0; return () => ({ sort: async () => (n++ === 0 ? offer : null) }); })();
  Appointment.find = () => ({ select: async () => [] });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("no") });
  await settle();
  assert.equal(offer.status, "waiting");
  assert.ok(state.sent.some((m) => /waiting list/.test(m)));

  // No offer: YES just confirms the upcoming appointment
  const appt = { _id: "a1", patient: "507f1f77bcf86cd799439050", doctor: DOCTOR_ID, scheduledAt: new Date(Date.now() + 86400e3), status: "scheduled", save: async () => {} };
  state = stubWebhook({ appointment: appt });
  await call("/webhooks/whatsapp", { method: "POST", ...signed("yes") });
  await settle();
  assert.equal(appt.status, "confirmed");
});

// ---- Waiting list: offering a freed slot ------------------------------------------------

test("a freed slot is offered to the oldest matching entry, skipping opted-out patients", async () => {
  const { offerFreedSlot } = require("../utils/waitlist");
  const start = DateTime.fromISO(`${monday}T11:00`, { zone: "Asia/Kolkata" }).toJSDate();
  const mk = (id, extra = {}) => ({ _id: id, patient: { _id: `p${id}`, clinic: CLINIC_ID, name: `P${id}`, phone: "+919876543210", email: "x@x.co", preferredChannel: "whatsapp", language: "en", ...extra } });
  const entries = [mk("1", { messagingOptOut: true }), mk("2"), mk("3")];

  stubWebhook();
  Doctor.findOne = async () => doctor();
  Appointment.find = () => ({ select: async () => [] });
  Waitlist.findOne = async () => null; // nobody holds an offer for this slot yet
  let query;
  Waitlist.find = (q) => (query = q, { sort: () => ({ limit: () => ({ populate: async () => entries }) }) });
  const claimed = [];
  Waitlist.findOneAndUpdate = async (f, u) => (claimed.push(f._id), { _id: f._id, status: "offered", offer: u.$set.offer });
  const sent = [];
  global.fetch = async (url, opts) => (String(url).includes("graph.facebook") ? (sent.push(JSON.parse(opts.body).text.body), { ok: true, json: async () => ({}) }) : realFetch(url, opts));

  const result = await offerFreedSlot(baseClinic(), DOCTOR_ID, start, 30);
  assert.equal(result._id, "2"); // entry 1 opted out, entry 2 is the oldest eligible
  assert.deepEqual(claimed, ["2"]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Reply YES/);
  assert.equal(query.status, "waiting");
  assert.equal(query.fromDate.$lte, monday);

  // a slot in the past, or one that is already taken, is never offered
  assert.equal(await offerFreedSlot(baseClinic(), DOCTOR_ID, new Date(Date.now() - 3600e3), 30), null);
  Appointment.find = () => ({ select: async () => [{ scheduledAt: start, durationMinutes: 30 }] });
  assert.equal(await offerFreedSlot(baseClinic(), DOCTOR_ID, start, 30), null);
});

// ---- Staff endpoints are protected ------------------------------------------------------

test("waiting list and feedback staff endpoints need a sign-in", async () => {
  for (const path of ["/waitlist", "/feedback"]) assert.equal((await call(path)).status, 401);
  assert.equal((await call("/waitlist", { method: "POST", body: {} })).status, 401);
});
