// Phase 4 tests: paging, roles, in-app alerts, delivery tracking (WhatsApp + Resend), analytics, message log, exports.
// Models are replaced by a small generic in-memory store, so no MongoDB or network is needed.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.WHATSAPP_APP_SECRET = "app-secret";
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from("resend-signing-secret").toString("base64")}`;

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { app } = require("../server");
const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Feedback = require("../models/Feedback");
const MessageLog = require("../models/MessageLog");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const { parsePaging, pageInfo } = require("../utils/paginate");
const { can, isBookable, ROLES } = require("../utils/permissions");
const { extractMessageId, recordDelivery, verifySvix } = require("../utils/delivery");
const { buildOverview, summariseMessages } = require("../utils/analytics");
const { notifyStaff } = require("../utils/inbox");

// ================================ a tiny in-memory database ================================
const CLINIC_ID = "507f1f77bcf86cd7994390c1";
const OTHER_CLINIC_ID = "507f1f77bcf86cd7994390c2";
const mkUser = (n, role) => ({ _id: `507f1f77bcf86cd7994390${n}`, role, active: true, clinic: CLINIC_ID, name: role });
const users = { admin: mkUser(11, "admin"), doctor: mkUser(12, "doctor"), receptionist: mkUser(13, "receptionist"), accountant: mkUser(14, "accountant"), staff: mkUser(15, "staff") };
const tokenFor = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
const clinic = { _id: CLINIC_ID, name: "Sunrise Clinic", active: true, timezone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91", settings: { slotMinutes: 30, workingHours: [] }, publicBooking: { enabled: false }, billing: {} };

let seq = 0;
const newId = () => (0x507f1f77bcf86cd700000000n + BigInt(++seq)).toString(16).padStart(24, "0");
const getPath = (doc, path) => path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), doc);

function cond(val, v) {
  if (v instanceof RegExp) return v.test(String(val));
  if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && Object.keys(v).some((k) => k.startsWith("$"))) {
    const one = (x) => String(x);
    if ("$in" in v && !v.$in.map(one).some((x) => (Array.isArray(val) ? val.map(one).includes(x) : one(val) === x))) return false;
    if ("$ne" in v && (Array.isArray(val) ? val.map(one).includes(one(v.$ne)) : one(val) === one(v.$ne))) return false;
    if ("$gte" in v && !(val >= v.$gte)) return false;
    if ("$lte" in v && !(val <= v.$lte)) return false;
    return true;
  }
  if (Array.isArray(val)) return val.map(String).includes(String(v));
  return String(val) === String(v);
}
function matches(doc, q) {
  return Object.entries(q).every(([k, v]) => {
    if (k === "$or") return v.some((alt) => matches(doc, alt));
    return cond(getPath(doc, k), v);
  });
}
function applyUpdate(doc, u) {
  for (const [k, v] of Object.entries(u.$set || {})) doc[k] = v;
  for (const [k, v] of Object.entries(u.$addToSet || {})) {
    doc[k] = doc[k] || [];
    if (!doc[k].map(String).includes(String(v))) doc[k].push(v);
  }
}
const mk = (o) => {
  Object.defineProperty(o, "toObject", { value: () => ({ ...o }), enumerable: false });
  return o;
};
// A query you can chain (select/populate/sort/skip/limit/lean) and await
function query(rows) {
  let list = rows;
  const q = {
    select: () => q,
    populate: () => q,
    lean: () => q,
    sort: (s) => {
      const [[k, dir]] = Object.entries(s);
      list = [...list].sort((a, b) => (a[k] > b[k] ? dir : a[k] < b[k] ? -dir : 0));
      return q;
    },
    skip: (n) => ((list = list.slice(n)), q),
    limit: (n) => ((list = list.slice(0, n)), q),
    then: (res, rej) => Promise.resolve(list.map((d) => mk({ ...d }))).then(res, rej),
  };
  return q;
}
function installModel(Model, rows) {
  Model.find = (q = {}) => query(rows.filter((d) => matches(d, q)));
  Model.findOne = (q = {}) => {
    const one = { select: () => one, populate: () => one, lean: () => one, then: (res, rej) => Promise.resolve(rows.find((d) => matches(d, q)) || null).then(res, rej) };
    return one;
  };
  Model.countDocuments = async (q = {}) => rows.filter((d) => matches(d, q)).length;
  Model.exists = async (q = {}) => (rows.some((d) => matches(d, q)) ? { _id: 1 } : null);
  Model.create = async (d) => {
    const doc = mk({ _id: newId(), createdAt: new Date(), ...d });
    rows.push(doc);
    return doc;
  };
  Model.findOneAndUpdate = async (q, u) => {
    const doc = rows.find((d) => matches(d, q));
    if (!doc) return null;
    applyUpdate(doc, u);
    return mk({ ...doc });
  };
  Model.updateOne = async (q, u) => {
    const doc = rows.find((d) => matches(d, q));
    if (doc) applyUpdate(doc, u);
    return { matchedCount: doc ? 1 : 0 };
  };
  Model.updateMany = async (q, u) => {
    const hit = rows.filter((d) => matches(d, q));
    hit.forEach((d) => applyUpdate(d, u));
    return { matchedCount: hit.length };
  };
}

const db = { patients: [], appointments: [], messages: [], notifications: [], feedback: [], audit: [] };
const reset = () => {
  for (const k of Object.keys(db)) db[k].length = 0;
};

let server, base;
const realFetch = global.fetch;
test.before(async () => {
  Doctor.findById = (id) => ({ select: async () => Object.values(users).find((u) => u._id === id) || null });
  Doctor.find = () => query(Object.values(users));
  Clinic.findById = async (id) => (String(id) === CLINIC_ID ? clinic : null);
  installModel(Patient, db.patients);
  installModel(Appointment, db.appointments);
  installModel(MessageLog, db.messages);
  installModel(Notification, db.notifications);
  installModel(Feedback, db.feedback);
  AuditLog.create = async (e) => db.audit.push(e);
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(reset);

const call = (path, { method = "GET", as, body, headers = {}, raw } = {}) =>
  realFetch(`${base}/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${tokenFor(users[as])}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });

const addPatient = (i, over = {}) =>
  Patient.create({ clinic: CLINIC_ID, name: `Patient ${String(i).padStart(2, "0")}`, phone: `+9198765432${String(i).padStart(2, "0")}`, email: `p${i}@example.com`, allergies: ["Penicillin"], notes: "Brief history", bloodGroup: "O+", createdAt: new Date(2026, 0, i), ...over });

// ================================ pure functions ================================

test("paging is opt-in, bounded and reports the total", () => {
  assert.equal(parsePaging({}).wanted, false);
  const p = parsePaging({ page: "3", limit: "10" });
  assert.deepEqual([p.wanted, p.page, p.limit, p.skip], [true, 3, 10, 20]);
  assert.equal(parsePaging({ page: "-4", limit: "9999" }).page, 1);
  assert.equal(parsePaging({ page: "2", limit: "9999" }, { maxLimit: 100 }).limit, 100);
  assert.equal(parsePaging({ page: "x", limit: "0" }).limit, 25);
  assert.deepEqual(pageInfo(51, { page: 2, limit: 25 }), { total: 51, page: 2, limit: 25, pages: 3 });
  assert.equal(pageInfo(0, { page: 1, limit: 25 }).pages, 1);
});

test("permissions: each role gets only what it needs", () => {
  assert.deepEqual(ROLES, ["admin", "doctor", "receptionist", "accountant", "staff"]);
  assert.equal(can("accountant", "billing.manage"), true);
  assert.equal(can("accountant", "patients.write"), false);
  assert.equal(can("accountant", "appointments.read"), false);
  assert.equal(can("receptionist", "billing.manage"), false);
  assert.equal(can("receptionist", "messages.view"), true);
  assert.equal(can("doctor", "messages.view"), false);
  assert.equal(can("staff", "export.data"), false);
  assert.equal(can("admin", "export.data"), true);
  assert.equal(can("admin", "no-such-permission"), false);
  assert.equal(isBookable({ role: "doctor" }), true);
  assert.equal(isBookable({ role: "admin" }), true);
  for (const role of ["staff", "receptionist", "accountant"]) assert.equal(isBookable({ role }), false);
});

test("provider message ids are found in each provider's response shape", () => {
  assert.equal(extractMessageId("whatsapp", { messages: [{ id: "wamid.1" }] }), "wamid.1");
  assert.equal(extractMessageId("sms", { sid: "SM1" }), "SM1");
  assert.equal(extractMessageId("email", { data: { id: "em_1" }, error: null }), "em_1");
  assert.equal(extractMessageId("whatsapp", null), undefined);
  assert.equal(extractMessageId("email", {}), undefined);
});

test("Svix signatures: valid, tampered, expired and wrong-secret", () => {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const rawBody = Buffer.from('{"type":"email.delivered"}');
  const now = Date.now();
  const timestamp = String(Math.floor(now / 1000));
  const sign = (key, ts = timestamp, body = rawBody) =>
    `v1,${crypto.createHmac("sha256", Buffer.from(key.replace(/^whsec_/, ""), "base64")).update(`msg_1.${ts}.`).update(body).digest("base64")}`;
  const check = (over = {}) => verifySvix({ secret, id: "msg_1", timestamp, signature: sign(secret), rawBody, now, ...over });

  assert.equal(check(), true);
  assert.equal(check({ signature: `v1,AAAA ${sign(secret)}` }), true, "one of several signatures matches");
  assert.equal(check({ rawBody: Buffer.from('{"type":"email.bounced"}') }), false);
  assert.equal(check({ signature: sign(`whsec_${Buffer.from("other").toString("base64")}`) }), false);
  assert.equal(check({ now: now + 10 * 60 * 1000 }), false, "older than five minutes");
  assert.equal(check({ id: undefined }), false);
  assert.equal(check({ secret: "" }), false);
});

test("analytics: rates, busiest times in the clinic's timezone, reminders and doctors", () => {
  const at = (iso) => new Date(iso);
  const appointments = [
    // 09:30 IST on Monday 5 Jan 2026 = 04:00 UTC
    { scheduledAt: at("2026-01-05T04:00:00Z"), status: "completed", source: "public", doctor: "d1", patient: "p1", reminder24hSentAt: at("2026-01-04T04:00:00Z") },
    { scheduledAt: at("2026-01-05T04:30:00Z"), status: "no-show", source: "staff", doctor: "d1", patient: "p2" },
    { scheduledAt: at("2026-01-06T04:00:00Z"), status: "completed", source: "staff", doctor: "d2", patient: "p1", reminder24hSentAt: at("2026-01-05T04:00:00Z") },
    { scheduledAt: at("2026-01-06T05:00:00Z"), status: "cancelled", source: "staff", doctor: "d2", patient: "p3" },
    { scheduledAt: at("2026-01-07T05:00:00Z"), status: "no-show", source: "staff", doctor: "d2", patient: "p4" },
  ];
  const o = buildOverview({
    appointments,
    doctors: [{ _id: "d1", name: "Dr One" }, { _id: "d2", name: "Dr Two" }],
    feedback: [{ rating: 5 }, { rating: 4 }, { rating: 2 }],
    messages: [{ channel: "email", status: "delivered", type: "reminder_24h" }, { channel: "email", status: "failed", type: "reminder_24h" }, { channel: "whatsapp", status: "read", type: "reminder_24h" }, { channel: "whatsapp", status: "inbound", type: "inbound_reply" }],
    newPatients: 3,
    totalPatients: 40,
    tz: "Asia/Kolkata",
    start: at("2026-01-01T00:00:00Z"),
    end: at("2026-01-31T00:00:00Z"),
  });
  const a = o.appointments;
  assert.equal(a.total, 5);
  assert.equal(a.noShowRatePercent, 50, "2 no-shows of 4 resolved visits");
  assert.equal(a.cancellationRatePercent, 20);
  assert.deepEqual(a.bySource, { public: 1, staff: 4 });
  assert.equal(a.byWeekday[0], 2, "Monday: the two 5 Jan visits");
  assert.equal(a.byWeekday[1], 1, "Tuesday: one kept, the cancelled one is not counted");
  assert.equal(a.byHour[9], 2, "two visits at 09:30 IST, not the UTC hour");
  assert.equal(a.byHour[10], 2, "10:00 and 10:30 IST");
  assert.equal(a.seriesUnit, "day");
  assert.deepEqual(a.series.map((s) => [s.key, s.total]), [["2026-01-05", 2], ["2026-01-06", 2], ["2026-01-07", 1]]);
  assert.deepEqual(o.reminders, { remindedVisits: 2, noShowRatePercentReminded: 0, notRemindedVisits: 2, noShowRatePercentNotReminded: 100 });
  assert.equal(o.doctors[0].name, "Dr Two");
  assert.equal(o.doctors[0].noShowRatePercent, 50);
  assert.deepEqual(o.patients, { total: 40, new: 3, seen: 3, returning: 1 });
  assert.deepEqual(o.feedback, { count: 3, average: 3.7 });
  assert.equal(o.messages.total, 3, "patient replies are not counted as messages we sent");
  assert.equal(o.messages.deliveredPercent, 66.7);
  assert.equal(o.messages.failedPercent, 33.3);
});

test("analytics: a long range is grouped by month, and an empty range is all zeros", () => {
  const o = buildOverview({
    appointments: [{ scheduledAt: new Date("2026-01-10T05:00:00Z"), status: "completed", doctor: "d", patient: "p" }, { scheduledAt: new Date("2026-03-10T05:00:00Z"), status: "completed", doctor: "d", patient: "p" }],
    doctors: [], feedback: [], messages: [], newPatients: 0, totalPatients: 0, tz: "UTC", start: new Date("2026-01-01"), end: new Date("2026-06-30"),
  });
  assert.equal(o.appointments.seriesUnit, "month");
  assert.deepEqual(o.appointments.series.map((s) => s.key), ["2026-01", "2026-03"]);
  assert.equal(o.doctors[0].name, "Former doctor");

  const empty = buildOverview({ appointments: [], doctors: [], feedback: [], messages: [], newPatients: 0, totalPatients: 0, tz: "UTC", start: new Date(), end: new Date() });
  assert.equal(empty.appointments.noShowRatePercent, 0);
  assert.equal(empty.feedback.average, 0);
  assert.equal(summariseMessages([]).deliveredPercent, 0);
});

// ================================ in-app alerts ================================

test("notifyStaff stores an alert, skips recent duplicates and never throws", async () => {
  const first = await notifyStaff(CLINIC_ID, { type: "system", title: "Hello", roles: ["admin"], dedupeHours: 24 });
  assert.ok(first);
  assert.equal(await notifyStaff(CLINIC_ID, { type: "system", title: "Hello", roles: ["admin"], dedupeHours: 24 }), null, "duplicate within 24h is skipped");
  assert.ok(await notifyStaff(CLINIC_ID, { type: "system", title: "Hello", roles: ["admin"] }), "without dedupe it is stored");
  assert.equal(await notifyStaff(CLINIC_ID, { type: "system" }), null, "no title: nothing stored");

  const original = Notification.create;
  Notification.create = async () => {
    throw new Error("database down");
  };
  const originalError = console.error;
  console.error = () => {};
  assert.equal(await notifyStaff(CLINIC_ID, { type: "system", title: "x" }), null);
  console.error = originalError;
  Notification.create = original;
});

test("alerts are shown to the roles they are meant for, per clinic, with read state per person", async () => {
  await notifyStaff(CLINIC_ID, { type: "booking", title: "New online booking", roles: ["admin", "receptionist"] });
  await notifyStaff(CLINIC_ID, { type: "payment", title: "Payment received", roles: ["admin", "accountant"] });
  await notifyStaff(OTHER_CLINIC_ID, { type: "booking", title: "Another clinic", roles: ["admin", "accountant", "receptionist"] });

  assert.equal((await call("/notifications")).status, 401);
  const admin = await (await call("/notifications", { as: "admin" })).json();
  assert.equal(admin.items.length, 2);
  assert.equal(admin.unread, 2);
  assert.ok(!admin.items.some((n) => n.title === "Another clinic"), "other clinics' alerts are never shown");
  assert.equal("readBy" in admin.items[0], false, "who read it is not exposed");

  const accountant = await (await call("/notifications", { as: "accountant" })).json();
  assert.deepEqual(accountant.items.map((n) => n.title), ["Payment received"]);
  assert.equal((await (await call("/notifications/unread-count", { as: "receptionist" })).json()).unread, 1);
  assert.equal((await (await call("/notifications/unread-count", { as: "doctor" })).json()).unread, 0);

  // Reading is per person: the admin reading it does not mark it read for the receptionist
  const booking = admin.items.find((n) => n.title === "New online booking");
  assert.equal((await call(`/notifications/${booking._id}/read`, { method: "POST", as: "admin" })).status, 200);
  assert.equal((await (await call("/notifications/unread-count", { as: "admin" })).json()).unread, 1);
  assert.equal((await (await call("/notifications/unread-count", { as: "receptionist" })).json()).unread, 1);

  // A role that cannot see an alert cannot mark it read either
  await call(`/notifications/${booking._id}/read`, { method: "POST", as: "accountant" });
  assert.equal((await (await call("/notifications/unread-count", { as: "receptionist" })).json()).unread, 1);

  assert.equal((await call("/notifications/read-all", { method: "POST", as: "admin" })).status, 200);
  const after = await (await call("/notifications?unread=1", { as: "admin" })).json();
  assert.equal(after.items.length, 0);
  assert.equal(after.unread, 0);
  assert.equal((await call("/notifications/not-an-id/read", { method: "POST", as: "admin" })).status, 400);
});

// ================================ delivery tracking ================================

const logMessage = (over = {}) => MessageLog.create({ clinic: CLINIC_ID, patient: "507f1f77bcf86cd799439021", type: "reminder_24h", channel: "whatsapp", status: "sent", providerMessageId: "wamid.1", ...over });

test("a message only moves forward: sent -> delivered -> read; a delivered message cannot fail", async () => {
  await logMessage();
  assert.equal(await recordDelivery({ providerMessageId: "unknown", status: "delivered" }), null);
  assert.equal(await recordDelivery({ providerMessageId: undefined, status: "delivered" }), null);
  assert.equal(await recordDelivery({ providerMessageId: "wamid.1", status: "sent" }), null, "'sent' is not an update");

  const delivered = await recordDelivery({ providerMessageId: "wamid.1", status: "delivered" });
  assert.equal(delivered.status, "delivered");
  assert.ok(delivered.deliveredAt);
  assert.equal(await recordDelivery({ providerMessageId: "wamid.1", status: "delivered" }), null, "a repeated event changes nothing");
  assert.equal(await recordDelivery({ providerMessageId: "wamid.1", status: "failed", error: "late" }), null, "delivered stays delivered");
  assert.equal((await recordDelivery({ providerMessageId: "wamid.1", status: "read" })).status, "read");
  assert.equal(await recordDelivery({ providerMessageId: "wamid.1", status: "delivered" }), null, "read does not go back to delivered");
  assert.equal(db.messages[0].status, "read");
});

test("a failure is recorded with its reason, and a late 'delivered' can still correct it", async () => {
  await logMessage({ providerMessageId: "wamid.2" });
  const failed = await recordDelivery({ providerMessageId: "wamid.2", status: "failed", error: "Re-engagement message: 24 hour window" });
  assert.equal(failed.status, "failed");
  assert.match(failed.errorMessage, /24 hour/);
  assert.equal((await recordDelivery({ providerMessageId: "wamid.2", status: "read" })).status, "read");
});

const metaBody = (statuses) => JSON.stringify({ entry: [{ changes: [{ value: { statuses } }] }] });
const metaCall = (body) =>
  call("/webhooks/whatsapp", { method: "POST", raw: body, headers: { "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", "app-secret").update(body).digest("hex")}` } });
const settle = () => new Promise((r) => setTimeout(r, 40));

test("WhatsApp delivery receipts update the message log; a failure alerts the front desk once", async () => {
  const patient = await addPatient(1, { _id: "507f1f77bcf86cd799439021" });
  await logMessage({ providerMessageId: "wamid.A", patient: patient._id });
  await logMessage({ providerMessageId: "wamid.B", patient: patient._id });

  assert.equal((await call("/webhooks/whatsapp", { method: "POST", raw: metaBody([{ id: "wamid.A", status: "read" }]) })).status, 401, "unsigned receipts are refused");

  assert.equal((await metaCall(metaBody([{ id: "wamid.A", status: "delivered" }, { id: "wamid.A", status: "read" }, { id: "wamid.B", status: "failed", errors: [{ title: "Undeliverable", message: "Number not on WhatsApp" }] }]))).status, 200);
  await settle();
  assert.equal(db.messages.find((m) => m.providerMessageId === "wamid.A").status, "read");
  const b = db.messages.find((m) => m.providerMessageId === "wamid.B");
  assert.equal(b.status, "failed");
  assert.match(b.errorMessage, /Undeliverable: Number not on WhatsApp/);
  assert.equal(db.notifications.length, 1);
  assert.match(db.notifications[0].title, /Patient 01 was not delivered/);
  assert.ok(db.notifications[0].roles.includes("receptionist") && !db.notifications[0].roles.includes("accountant"));

  // The same receipt arriving twice does not raise a second alert
  await metaCall(metaBody([{ id: "wamid.B", status: "failed" }]));
  await settle();
  assert.equal(db.notifications.length, 1);
});

function resendCall(event, { secret = process.env.RESEND_WEBHOOK_SECRET, tamper = false, timestamp = String(Math.floor(Date.now() / 1000)) } = {}) {
  const body = JSON.stringify(event);
  const sig = crypto.createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`msg_9.${timestamp}.${body}`).digest("base64");
  return call("/webhooks/resend", {
    method: "POST",
    raw: tamper ? body.replace("email.", "emaiI.") : body,
    headers: { "svix-id": "msg_9", "svix-timestamp": timestamp, "svix-signature": `v1,${sig}` },
  });
}

test("Resend events: delivered, bounced and spam complaints; bad signatures are refused", async () => {
  const patient = await addPatient(2, { _id: "507f1f77bcf86cd799439022" });
  await logMessage({ channel: "email", providerMessageId: "em_1", patient: patient._id });
  await logMessage({ channel: "email", providerMessageId: "em_2", patient: patient._id });
  await logMessage({ channel: "email", providerMessageId: "em_3", patient: patient._id });

  assert.equal((await resendCall({ type: "email.delivered", data: { email_id: "em_1" } }, { tamper: true })).status, 401);
  assert.equal((await resendCall({ type: "email.delivered", data: { email_id: "em_1" } }, { secret: `whsec_${Buffer.from("wrong").toString("base64")}` })).status, 401);
  assert.equal((await resendCall({ type: "email.delivered", data: { email_id: "em_1" } }, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) })).status, 401);
  assert.equal((await call("/webhooks/resend", { method: "POST", body: { type: "email.delivered" } })).status, 401, "unsigned");
  assert.equal(db.messages[0].status, "sent", "nothing changed so far");

  assert.equal((await resendCall({ type: "email.delivered", data: { email_id: "em_1" } })).status, 200);
  assert.equal((await resendCall({ type: "email.bounced", data: { email_id: "em_2", bounce: { message: "Mailbox full" } } })).status, 200);
  await settle();
  assert.equal(db.messages[0].status, "delivered");
  assert.equal(db.messages[1].status, "failed");
  assert.match(db.messages[1].errorMessage, /Bounced: Mailbox full/);
  assert.equal(db.patients[0].messagingOptOut, undefined, "a bounce alone does not opt the patient out");

  assert.equal((await resendCall({ type: "email.complained", data: { email_id: "em_3" } })).status, 200);
  await settle();
  assert.equal(db.patients[0].messagingOptOut, true, "a spam complaint opts the patient out");
  assert.equal(db.patients[0].optedOutVia, "email");

  assert.equal((await resendCall({ type: "email.opened", data: { email_id: "em_1" } })).status, 200, "unhandled event types are accepted and ignored");
});

test("without RESEND_WEBHOOK_SECRET, production refuses Resend events", async () => {
  const saved = process.env.RESEND_WEBHOOK_SECRET;
  delete process.env.RESEND_WEBHOOK_SECRET;
  try {
    assert.equal((await call("/webhooks/resend", { method: "POST", body: { type: "email.delivered", data: { email_id: "x" } } })).status, 401);
  } finally {
    process.env.RESEND_WEBHOOK_SECRET = saved;
  }
});

// ================================ roles ================================

test("accountant: billing and patient names yes; clinical data, appointments and exports no", async () => {
  await addPatient(1);
  const list = await (await call("/patients", { as: "accountant" })).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Patient 01");
  assert.equal("allergies" in list[0], false);
  assert.equal("notes" in list[0], false);
  assert.equal("bloodGroup" in list[0], false);

  const doctorView = await (await call("/patients", { as: "doctor" })).json();
  assert.deepEqual(doctorView[0].allergies, ["Penicillin"]);

  assert.equal((await call("/patients", { method: "POST", as: "accountant", body: { name: "X", phone: "9876543299", email: "x@example.com" } })).status, 403);
  assert.equal((await call(`/patients/${list[0]._id}`, { method: "PUT", as: "accountant", body: { name: "Y" } })).status, 403);
  assert.equal((await call("/appointments", { as: "accountant" })).status, 403);
  assert.equal((await call("/appointments/today", { as: "accountant" })).status, 403);
  assert.equal((await call("/waitlist", { as: "accountant" })).status, 403);
  assert.equal((await call("/visits", { as: "accountant" })).status, 403);
  assert.equal((await call("/analytics/overview", { as: "accountant" })).status, 403);
  assert.equal((await call("/messages", { as: "accountant" })).status, 403);
  assert.equal((await call("/export/patients.csv", { as: "accountant" })).status, 403);
  assert.equal((await call("/feedback", { as: "accountant" })).status, 403);

  const profile = await (await call(`/patients/${list[0]._id}/profile`, { as: "accountant" })).json();
  assert.deepEqual([profile.appointments, profile.visits, profile.messages], [[], [], []]);
  assert.equal("allergies" in profile.patient, false);
});

test("accountant can manage billing; receptionist and staff cannot void or see revenue", async () => {
  for (const role of ["accountant", "admin"]) {
    assert.notEqual((await call("/billing/reports/revenue", { as: role })).status, 403, role);
  }
  for (const role of ["receptionist", "staff", "doctor"]) {
    assert.equal((await call("/billing/reports/revenue", { as: role })).status, 403, role);
    assert.equal((await call("/billing/export/invoices.csv", { as: role })).status, 403, role);
  }
  // everyone with billing access can list invoices
  for (const role of ["accountant", "receptionist", "staff", "doctor", "admin"]) {
    assert.notEqual((await call("/billing/invoices", { as: role })).status, 403, role);
  }
});

test("receptionist: front desk and message log, but no visit notes, revenue or exports", async () => {
  assert.equal((await call("/visits", { as: "receptionist" })).status, 403);
  assert.equal((await call("/export/messages.csv", { as: "receptionist" })).status, 403);
  assert.equal((await call("/audit", { as: "receptionist" })).status, 403);
  assert.equal((await call("/messages", { as: "receptionist" })).status, 200);
  assert.equal((await call("/analytics/overview", { as: "receptionist" })).status, 200);
  assert.equal((await call("/patients", { as: "receptionist" })).status, 200);
  assert.equal((await call("/messages", { as: "doctor" })).status, 403, "doctors do not see the message log");
});

test("only an admin can create accounts, and only with a known role", async () => {
  const body = { name: "Rita", email: "rita@example.com", password: "a-long-password-1", role: "accountant" };
  assert.equal((await call("/doctors", { method: "POST", as: "receptionist", body })).status, 403);
  assert.equal((await call("/doctors", { method: "POST", as: "admin", body: { ...body, role: "superuser" } })).status, 400);
});

// ================================ paging and search ================================

test("patients: a plain list without `page`, an envelope with it; search and sort work", async () => {
  for (let i = 1; i <= 30; i++) await addPatient(i);

  const plain = await (await call("/patients", { as: "admin" })).json();
  assert.ok(Array.isArray(plain) && plain.length === 30, "unchanged for older screens");

  const p1 = await (await call("/patients?page=1&limit=10", { as: "admin" })).json();
  assert.deepEqual([p1.items.length, p1.total, p1.page, p1.pages, p1.limit], [10, 30, 1, 3, 10]);
  const p3 = await (await call("/patients?page=3&limit=10", { as: "admin" })).json();
  assert.equal(p3.items.length, 10);
  assert.notEqual(p1.items[0]._id, p3.items[0]._id);
  const beyond = await (await call("/patients?page=9&limit=10", { as: "admin" })).json();
  assert.deepEqual([beyond.items.length, beyond.total], [0, 30]);

  const byName = await (await call("/patients?page=1&limit=5&sort=name", { as: "admin" })).json();
  assert.deepEqual(byName.items.map((p) => p.name), ["Patient 01", "Patient 02", "Patient 03", "Patient 04", "Patient 05"]);

  const search = await (await call("/patients?page=1&search=patient%2012", { as: "admin" })).json();
  assert.deepEqual(search.items.map((p) => p.name), ["Patient 12"]);
  assert.equal(search.total, 1);
  // regex characters in the search are matched literally, never as a pattern
  assert.equal((await (await call("/patients?page=1&search=.*", { as: "admin" })).json()).total, 0);
});

test("patients: opted-out filter", async () => {
  await addPatient(1);
  await addPatient(2, { messagingOptOut: true });
  const r = await (await call("/patients?page=1&optedOut=1", { as: "admin" })).json();
  assert.deepEqual(r.items.map((p) => p.name), ["Patient 02"]);
});

test("appointments: paging envelope, and the plain list still works", async () => {
  for (let i = 0; i < 12; i++) {
    await Appointment.create({ clinic: CLINIC_ID, patient: "507f1f77bcf86cd799439021", doctor: users.doctor._id, scheduledAt: new Date(Date.UTC(2026, 5, 1 + i, 5)), status: "scheduled" });
  }
  assert.equal((await (await call("/appointments", { as: "staff" })).json()).length, 12);
  const page = await (await call("/appointments?page=2&limit=5", { as: "staff" })).json();
  assert.deepEqual([page.items.length, page.total, page.pages], [5, 12, 3]);
  assert.equal((await call("/appointments?page=1&q=" + "x".repeat(200), { as: "staff" })).status, 400);
});

// ================================ analytics, message log, exports ================================

test("analytics overview: validates its range and doctor, and returns the figures", async () => {
  assert.equal((await call("/analytics/overview")).status, 401);
  assert.equal((await call("/analytics/overview?from=2024-01-01&to=2026-06-01", { as: "admin" })).status, 400, "more than 400 days");
  assert.equal((await call("/analytics/overview?from=2026-06-10&to=2026-06-01", { as: "admin" })).status, 400, "to before from");
  assert.equal((await call("/analytics/overview?from=banana", { as: "admin" })).status, 400);
  assert.equal((await call("/analytics/overview?doctor=nope", { as: "admin" })).status, 400);

  await Appointment.create({ clinic: CLINIC_ID, patient: "p1", doctor: users.doctor._id, scheduledAt: new Date("2026-06-03T05:00:00Z"), status: "completed", source: "public" });
  await Appointment.create({ clinic: CLINIC_ID, patient: "p2", doctor: users.doctor._id, scheduledAt: new Date("2026-06-04T05:00:00Z"), status: "no-show" });
  await Appointment.create({ clinic: OTHER_CLINIC_ID, patient: "p9", doctor: "other", scheduledAt: new Date("2026-06-04T05:00:00Z"), status: "completed" });
  const res = await call("/analytics/overview?from=2026-06-01&to=2026-06-30", { as: "doctor" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.appointments.total, 2, "another clinic's appointments are not counted");
  assert.equal(data.appointments.noShowRatePercent, 50);
  assert.equal(data.doctors[0].name, "doctor");
});

test("message log: filters, paging, replies hidden by default, and a summary", async () => {
  await logMessage({ providerMessageId: "a", status: "delivered", channel: "whatsapp", createdAt: new Date() });
  await logMessage({ providerMessageId: "b", status: "failed", channel: "email", createdAt: new Date() });
  await logMessage({ providerMessageId: "c", status: "read", channel: "whatsapp", createdAt: new Date() });
  await logMessage({ providerMessageId: "d", type: "inbound_reply", status: "delivered", createdAt: new Date() });
  await MessageLog.create({ clinic: OTHER_CLINIC_ID, patient: "x", type: "manual", channel: "email", status: "sent", createdAt: new Date() });

  assert.equal((await call("/messages")).status, 401);
  const all = await (await call("/messages", { as: "receptionist" })).json();
  assert.equal(all.total, 3, "no patient replies, no other clinic");
  assert.equal(all.items.length, 3);
  assert.equal("providerResponse" in all.items[0], false);

  assert.equal((await (await call("/messages?status=failed", { as: "receptionist" })).json()).total, 1);
  assert.equal((await (await call("/messages?channel=whatsapp", { as: "receptionist" })).json()).total, 2);
  assert.equal((await (await call("/messages?type=inbound_reply", { as: "receptionist" })).json()).total, 1);
  assert.equal((await call("/messages?status=exploded", { as: "receptionist" })).status, 400);
  assert.equal((await call("/messages?channel=pigeon", { as: "receptionist" })).status, 400);
  assert.equal((await call("/messages?type=a$b", { as: "receptionist" })).status, 400);
  assert.equal((await call("/messages?patient=zzz", { as: "receptionist" })).status, 400);
  const paged = await (await call("/messages?limit=2&page=2", { as: "receptionist" })).json();
  assert.deepEqual([paged.items.length, paged.pages], [1, 2]);

  const s = await (await call("/messages/summary", { as: "admin" })).json();
  assert.equal(s.total, 3);
  assert.equal(s.deliveredPercent, 66.7);
  assert.equal(s.byChannel.whatsapp.read, 1);
});

test("exports: admin only, CSV with safe cells, and every export is audited", async () => {
  await addPatient(1, { name: "=HYPERLINK(\"http://evil\")", allergies: ["Penicillin", "Peanuts"] });
  const res = await call("/export/patients.csv", { as: "admin" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(res.headers.get("content-disposition"), /patients\.csv/);
  const text = await res.text();
  assert.match(text, /^.?Name,Phone,Email/);
  assert.match(text, /,\+919876543201,/, "phone numbers are not mangled");
  assert.match(text, /"'=HYPERLINK\(""http:\/\/evil""\)"/, "formula cells are neutralised");
  assert.match(text, /Penicillin; Peanuts/);
  assert.ok(db.audit.some((a) => a.action === "export" && /1 patient/.test(a.summary)));

  await Appointment.create({ clinic: CLINIC_ID, patient: "p", doctor: users.doctor._id, scheduledAt: new Date("2026-06-03T05:00:00Z"), status: "completed", source: "public", reason: "+cmd" });
  const appts = await (await call("/export/appointments.csv?from=2026-06-01&to=2026-06-30", { as: "admin" })).text();
  assert.match(appts, /2026-06-03 10:30/, "times are in the clinic's timezone");
  assert.match(appts, /'\+cmd/);
  assert.equal((await call("/export/appointments.csv?status=wrong", { as: "admin" })).status, 400);
  assert.equal((await call("/export/appointments.csv?from=nope", { as: "admin" })).status, 400);
  assert.equal((await call("/export/messages.csv", { as: "admin" })).status, 200);
  assert.equal((await call("/export/patients.csv")).status, 401);
});
