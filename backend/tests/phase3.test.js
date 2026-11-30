// Phase 3 tests: money, tax, invoice numbering, payments, Razorpay, reports, permissions and clinic isolation.
// The database is replaced by a small in-memory store (supporting just the queries the billing code uses) and the
// Razorpay and email APIs are stubbed, so no MongoDB or network is needed.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.WHATSAPP_APP_SECRET = "app-secret";
process.env.PUBLIC_PAY_LIMIT = "1000";
process.env.RESEND_API_KEY = "re_test";
process.env.RESEND_FROM_EMAIL = "clinic@example.com";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { DateTime } = require("luxon");
const { app } = require("../server");
// In-app alerts are written to the database; these tests have no database, so the write is a no-op here
require("../models/Notification").create = async () => null;
require("../models/Notification").exists = async () => null;
const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Service = require("../models/Service");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Counter = require("../models/Counter");
const AuditLog = require("../models/AuditLog");
const MessageLog = require("../models/MessageLog");
const { encrypt, decrypt } = require("../utils/crypto");
const { amountInWords, formatMinor } = require("../utils/money");
const { computeInvoice, financialYear, formatInvoiceNumber, nextInvoiceNumber, statusFor } = require("../utils/billing");
const { toCsv } = require("../utils/csv");
const rzp = require("../utils/razorpay");
const { buildRevenueReport } = require("../utils/reports");

// ================================ pure functions ================================

test("amounts are spelled out in Indian numbering and formatted without floating point", () => {
  assert.equal(amountInWords(125050, "INR"), "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only");
  assert.equal(amountInWords(50000, "INR"), "Rupees Five Hundred Only");
  assert.equal(amountInWords(0, "INR"), "Rupees Zero Only");
  assert.equal(amountInWords(1234567800, "INR"), "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only");
  assert.equal(amountInWords(10000000, "INR"), "Rupees One Lakh Only");
  assert.equal(amountInWords(100, "USD"), "");
  assert.equal(formatMinor(123456789), "1,234,567.89");
  assert.equal(formatMinor(5), "0.05");
});

test("invoice maths: tax per line, discounts, rounding and the CGST/SGST/IGST split", () => {
  const r = computeInvoice(
    [
      { description: "Consultation", quantity: 2, unitPrice: 50000, discount: 10000, taxRate: 18 }, // 1000.00 - 100.00 = 900.00, tax 162.00
      { description: "Dressing", quantity: 1, unitPrice: 333, taxRate: 12 }, // tax 39.96 -> 40
      { description: "Free advice", quantity: 1, unitPrice: 0 },
    ],
    { gstSplit: true }
  );
  assert.equal(r.lines[0].taxable, 90000);
  assert.equal(r.lines[0].tax, 16200);
  assert.equal(r.lines[0].total, 106200);
  assert.equal(r.lines[1].tax, 40);
  assert.equal(r.gross, 100000 + 333);
  assert.equal(r.discountTotal, 10000);
  assert.equal(r.taxableTotal, 90000 + 333);
  assert.equal(r.taxTotal, 16240);
  assert.equal(r.total, 90333 + 16240);
  // the split always adds back up exactly, even for odd amounts
  for (const row of r.taxBreakup) assert.equal(row.cgst + row.sgst, row.tax);
  assert.equal(r.cgstTotal + r.sgstTotal, r.taxTotal);
  assert.equal(r.igstTotal, 0);
  assert.deepEqual(r.taxBreakup.map((b) => b.rate), [0, 12, 18]);

  const inter = computeInvoice([{ description: "X", quantity: 1, unitPrice: 10000, taxRate: 18 }], { gstSplit: true, interState: true });
  assert.equal(inter.igstTotal, 1800);
  assert.equal(inter.cgstTotal + inter.sgstTotal, 0);

  const plain = computeInvoice([{ description: "X", quantity: 1, unitPrice: 10000, taxRate: 18 }]);
  assert.equal(plain.taxTotal, 1800);
  assert.equal(plain.cgstTotal + plain.sgstTotal + plain.igstTotal, 0); // no GST split unless the clinic uses it

  assert.equal(computeInvoice([{ description: "X", quantity: 1, unitPrice: 10001, taxRate: 2.5 }]).taxTotal, 250);
  assert.equal(computeInvoice([{ description: "X", quantity: 1, unitPrice: 50, taxRate: 5 }]).taxTotal, 3); // 2.5 rounds half up
  const odd = computeInvoice([{ description: "X", quantity: 1, unitPrice: 5, taxRate: 100 }], { gstSplit: true });
  assert.equal(odd.cgstTotal, 3);
  assert.equal(odd.sgstTotal, 2);
});

test("invoice lines are validated (the client never decides totals)", () => {
  const ok = { description: "X", quantity: 1, unitPrice: 100 };
  const bad = (line, opts) => assert.throws(() => computeInvoice(Array.isArray(line) ? line : [line], opts), (e) => e.status === 400);
  bad([]);
  bad("nope");
  bad({ ...ok, description: "" });
  bad({ ...ok, description: "x".repeat(201) });
  bad({ ...ok, quantity: 0 });
  bad({ ...ok, quantity: 1.5 });
  bad({ ...ok, quantity: 10001 });
  bad({ ...ok, unitPrice: -1 });
  bad({ ...ok, unitPrice: 10.5 }); // decimals are not amounts: money is whole paise
  bad({ ...ok, unitPrice: "100" });
  bad({ ...ok, discount: 101 });
  bad({ ...ok, discount: -5 });
  bad({ ...ok, taxRate: 101 });
  bad({ ...ok, taxRate: 2.555 });
  bad({ ...ok, taxRate: "18" });
  bad(Array.from({ length: 51 }, () => ok));
  bad({ ...ok, quantity: 10000, unitPrice: 100000000000 });
});

test("statuses, financial years and invoice numbers", async () => {
  assert.equal(statusFor(1000, 0), "unpaid");
  assert.equal(statusFor(1000, 1), "partial");
  assert.equal(statusFor(1000, 1000), "paid");
  assert.equal(statusFor(0, 0), "paid");

  const ist = (iso) => DateTime.fromISO(iso, { zone: "Asia/Kolkata" }).toJSDate();
  assert.equal(financialYear(ist("2026-03-31T23:30"), "Asia/Kolkata", "IN").label, "2025-26");
  assert.equal(financialYear(ist("2026-04-01T00:30"), "Asia/Kolkata", "IN").label, "2026-27");
  assert.equal(financialYear(ist("2026-12-31T10:00"), "Asia/Kolkata", "IN").short, "26-27");
  assert.equal(financialYear(ist("2026-02-10T10:00"), "Asia/Kolkata", "US").label, "2026"); // calendar year outside India

  const n = formatInvoiceNumber("INV", { short: "26-27" }, 1);
  assert.equal(n, "INV/26-27/00001");
  assert.ok(formatInvoiceNumber("ABCD", { short: "26-27" }, 99999).length <= 16); // GST limit

  const calls = [];
  const original = Counter.findOneAndUpdate;
  Counter.findOneAndUpdate = async (filter, update) => (calls.push(filter._id), { seq: 7 });
  try {
    const r = await nextInvoiceNumber({ _id: "c1", timezone: "Asia/Kolkata", country: "IN", billing: { invoicePrefix: "CLN" } }, ist("2026-05-01T10:00"));
    assert.equal(r.number, "CLN/26-27/00007");
    assert.equal(calls[0], "invoice:c1:2026-27"); // one counter per clinic per financial year
  } finally {
    Counter.findOneAndUpdate = original;
  }
});

test("secrets are encrypted at rest and tamper-proof", () => {
  const stored = encrypt("my-razorpay-secret");
  assert.ok(!stored.includes("my-razorpay-secret"));
  assert.equal(decrypt(stored), "my-razorpay-secret");
  assert.notEqual(encrypt("my-razorpay-secret"), stored); // random IV
  assert.equal(decrypt(stored.slice(0, -4) + "AAAA"), null); // tampered
  assert.equal(decrypt("plain text"), null);
  assert.equal(decrypt(undefined), null);
  process.env.SECRETS_KEY = "another-key-entirely";
  assert.equal(decrypt(stored), null); // key changed
  delete process.env.SECRETS_KEY;
  assert.equal(decrypt(stored), "my-razorpay-secret");
});

test("CSV cells cannot run as spreadsheet formulas", () => {
  const csv = toCsv(["a", "b"], [["=HYPERLINK(\"http://evil\")", "Asha, Rao"], ["-12.50", "+91 98765"], ["नाम", 'say "hi"']]);
  assert.ok(csv.startsWith("﻿a,b\r\n"));
  assert.ok(csv.includes("\"'=HYPERLINK(\"\"http://evil\"\")\""));
  assert.ok(csv.includes('"Asha, Rao"'));
  assert.ok(csv.includes("-12.50")); // real negative numbers stay numbers
  assert.ok(csv.includes("'+91 98765"));
  assert.ok(csv.includes('"say ""hi"""'));
});

test("Razorpay signatures: checkout return and webhook", () => {
  const sig = crypto.createHmac("sha256", "secret").update("order_1|pay_1").digest("hex");
  assert.equal(rzp.verifyCheckoutSignature("secret", "order_1", "pay_1", sig), true);
  assert.equal(rzp.verifyCheckoutSignature("secret", "order_1", "pay_2", sig), false);
  assert.equal(rzp.verifyCheckoutSignature("other", "order_1", "pay_1", sig), false);
  assert.equal(rzp.verifyCheckoutSignature("secret", "order_1", "pay_1", "short"), false);
  assert.equal(rzp.verifyCheckoutSignature("secret", "order_1", "pay_1", undefined), false);

  const body = Buffer.from('{"event":"payment.captured"}');
  const wsig = crypto.createHmac("sha256", "whsec").update(body).digest("hex");
  assert.equal(rzp.verifyWebhookSignature(body, "whsec", wsig), true);
  assert.equal(rzp.verifyWebhookSignature(Buffer.from('{"event":"x"}'), "whsec", wsig), false);
  assert.equal(rzp.verifyWebhookSignature(body, "", wsig), false);
  assert.equal(rzp.verifyWebhookSignature(undefined, "whsec", wsig), false);
});

test("revenue report totals, tax summary, aging and bucketing", () => {
  const tz = "Asia/Kolkata";
  const at = (iso) => DateTime.fromISO(iso, { zone: tz }).toJSDate();
  const inv = (over) => ({ total: 11800, taxableTotal: 10000, taxTotal: 1800, discountTotal: 0, lines: [{ description: "Consultation", quantity: 1, taxable: 10000 }], taxBreakup: [{ rate: 18, taxable: 10000, tax: 1800, cgst: 900, sgst: 900, igst: 0 }], snapshot: { doctorName: "Dr. A" }, ...over });
  const invoices = [
    inv({ issueDate: at("2026-06-01T10:00") }),
    inv({ issueDate: at("2026-06-01T20:00"), snapshot: { doctorName: "Dr. B" } }),
    inv({ issueDate: at("2026-06-03T09:00"), total: 5000, taxableTotal: 5000, taxTotal: 0, taxBreakup: [{ rate: 0, taxable: 5000, tax: 0 }], lines: [{ description: "Dressing", quantity: 2, taxable: 5000 }] }),
  ];
  const payments = [
    { amount: 11800, method: "upi", receivedAt: at("2026-06-01T11:00") },
    { amount: 3000, method: "cash", receivedAt: at("2026-06-03T11:00") },
    { amount: 2000, method: "cash", receivedAt: at("2026-06-03T12:00") },
  ];
  const now = at("2026-07-20T10:00");
  const open = [
    { _id: "a", number: "N1", total: 11800, amountPaid: 0, issueDate: at("2026-07-10T10:00"), snapshot: { patientName: "P1" } }, // 10 days
    { _id: "b", number: "N2", total: 5000, amountPaid: 2000, issueDate: at("2026-06-01T10:00"), dueDate: at("2026-06-15T10:00"), snapshot: { patientName: "P2" } }, // 49 days, overdue
    { _id: "c", number: "N3", total: 1000, amountPaid: 0, issueDate: at("2026-02-01T10:00"), snapshot: { patientName: "P3" } }, // 169 days
  ];
  const r = buildRevenueReport({ invoices, payments, open, voidedCount: 1, from: "2026-06-01", to: "2026-06-05", tz, now });

  assert.equal(r.totals.billed, 11800 * 2 + 5000);
  assert.equal(r.totals.collected, 16800);
  assert.equal(r.totals.tax, 3600);
  assert.equal(r.totals.invoices, 3);
  assert.equal(r.totals.voided, 1);
  assert.equal(r.totals.outstanding, 11800 + 3000 + 1000);
  assert.equal(r.totals.overdue, 3000);
  assert.deepEqual(r.aging, { current: 11800, d31to60: 3000, d61to90: 0, over90: 1000 });
  assert.equal(r.bucket, "day");
  assert.equal(r.series.length, 5);
  assert.deepEqual(r.series[0], { date: "2026-06-01", billed: 23600, collected: 11800 });
  assert.deepEqual(r.series[2], { date: "2026-06-03", billed: 5000, collected: 5000 });
  assert.deepEqual(r.byDoctor.map((d) => [d.doctor, d.billed]), [["Dr. A", 16800], ["Dr. B", 11800]]);
  assert.equal(r.byMethod.find((m) => m.method === "cash").amount, 5000);
  assert.equal(r.byMethod[0].method, "upi"); // biggest first
  assert.equal(r.byService[0].description, "Consultation");
  assert.equal(r.byService[0].amount, 20000);
  assert.deepEqual(r.taxSummary.rows.map((x) => x.rate), [0, 18]);
  assert.equal(r.taxSummary.totals.cgst, 1800);
  assert.equal(r.topOutstanding[0].number, "N1");

  const long = buildRevenueReport({ invoices: [], payments: [], open: [], from: "2026-01-01", to: "2026-12-31", tz, now });
  assert.equal(long.bucket, "month");
  assert.equal(long.series.length, 12);
});

// ================================ API tests with an in-memory database ================================

const CLINIC_ID = "507f1f77bcf86cd7994390c1";
const OTHER_CLINIC_ID = "507f1f77bcf86cd7994390c2";
const PATIENT_ID = "507f1f77bcf86cd799439021";
const DOCTOR_ID = "507f1f77bcf86cd799439022";
const SERVICE_ID = "507f1f77bcf86cd799439031";
const APPT_ID = "507f1f77bcf86cd799439041";

const users = {
  admin: { _id: "507f1f77bcf86cd799439011", role: "admin", active: true, clinic: CLINIC_ID, name: "Admin" },
  doctor: { _id: DOCTOR_ID, role: "doctor", active: true, clinic: CLINIC_ID, name: "House" },
  staff: { _id: "507f1f77bcf86cd799439012", role: "staff", active: true, clinic: CLINIC_ID, name: "Desk" },
};
const tokenFor = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);

const KEY_SECRET = "razorpay-key-secret";
const WEBHOOK_SECRET = "razorpay-webhook-secret";
const clinic = {
  _id: CLINIC_ID,
  name: "Sunrise Clinic",
  address: "1 Main Road, Kolkata",
  phone: "+913300000000",
  active: true,
  country: "IN",
  timezone: "Asia/Kolkata",
  currency: "INR",
  defaultCountryCode: "+91",
  settings: { slotMinutes: 30, workingHours: [] },
  publicBooking: { enabled: false },
  billing: {
    taxName: "GST",
    taxId: "22AAAAA0000A1Z5",
    gstSplit: true,
    invoicePrefix: "INV",
    dueDays: 7,
    paymentInstructions: "UPI: sunrise@upi",
    terms: "",
    onlinePayments: { enabled: true, keyId: "rzp_test_abc123", keySecret: encrypt(KEY_SECRET), webhookSecret: encrypt(WEBHOOK_SECRET), keySet: true, webhookSet: true },
  },
  save: async () => {},
};

// ---- A tiny in-memory database that understands just the queries the billing code makes ----
let seqId = 0;
const newId = () => (0x507f1f77bcf86cd700000000n + BigInt(++seqId)).toString(16).padStart(24, "0");
const db = { invoices: [], payments: [], counters: new Map(), audit: [], messages: [] };

const mk = (o) => {
  Object.defineProperty(o, "toObject", { value: () => JSON.parse(JSON.stringify(o)), enumerable: false });
  return o;
};
const get = (doc, path) => path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), doc);
function matches(doc, q) {
  return Object.entries(q).every(([k, v]) => {
    if (k === "$or") return true;
    const val = get(doc, k);
    if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && Object.keys(v).some((x) => x.startsWith("$"))) {
      if ("$in" in v && !v.$in.map(String).includes(String(val))) return false;
      if ("$lte" in v && !(val <= v.$lte)) return false;
      if ("$gte" in v && !(val >= v.$gte)) return false;
      if ("$exists" in v && (val !== undefined) !== v.$exists) return false;
      return true;
    }
    return String(val) === String(v);
  });
}
function applyUpdate(doc, update) {
  for (const [k, v] of Object.entries(update.$set || {})) {
    const parts = k.split(".");
    const last = parts.pop();
    parts.reduce((o, p) => (o[p] = o[p] || {}), doc)[last] = v;
  }
  for (const [k, v] of Object.entries(update.$inc || {})) doc[k] = (doc[k] || 0) + v;
  for (const k of Object.keys(update.$unset || {})) delete doc[k];
}
const chain = (value) => {
  const p = Promise.resolve(value);
  for (const m of ["populate", "select", "sort", "skip", "limit", "lean"]) p[m] = () => chain(value);
  return p;
};

function installDb() {
  db.invoices.length = 0;
  db.payments.length = 0;
  db.counters.clear();
  db.audit.length = 0;
  db.messages.length = 0;

  Invoice.create = async (d) => {
    const doc = mk({ _id: newId(), amountPaid: 0, payToken: crypto.randomBytes(20).toString("hex"), createdAt: new Date(), ...d });
    if (doc.appointment && db.invoices.some((i) => i.appointment && String(i.appointment) === String(doc.appointment) && i.status !== "void")) {
      throw Object.assign(new Error("dup"), { code: 11000 });
    }
    db.invoices.push(doc);
    return doc;
  };
  // Reads return copies, like a real database, so a stale copy can be out of date
  const copy = (d) => (d ? mk({ ...d }) : null);
  Invoice.findOne = (q) => chain(copy(db.invoices.find((i) => matches(i, q))));
  Invoice.find = (q) => chain(db.invoices.filter((i) => matches(i, q)).map(copy));
  Invoice.countDocuments = async (q) => db.invoices.filter((i) => matches(i, q)).length;
  Invoice.findOneAndUpdate = async (q, update) => {
    const doc = db.invoices.find((i) => matches(i, q));
    if (!doc) return null;
    applyUpdate(doc, update);
    return doc;
  };
  Invoice.updateOne = async (q, update) => {
    const doc = db.invoices.find((i) => matches(i, q));
    if (doc) applyUpdate(doc, update);
    return { matchedCount: doc ? 1 : 0 };
  };
  Invoice.deleteOne = async (q) => {
    const i = db.invoices.findIndex((x) => matches(x, q));
    if (i >= 0) db.invoices.splice(i, 1);
    return { deletedCount: i >= 0 ? 1 : 0 };
  };

  Payment.create = async (d) => {
    if (d.razorpay?.paymentId && db.payments.some((p) => String(p.clinic) === String(d.clinic) && p.razorpay?.paymentId === d.razorpay.paymentId)) {
      throw Object.assign(new Error("dup"), { code: 11000 });
    }
    const doc = mk({ _id: newId(), status: "received", ...d });
    db.payments.push(doc);
    return doc;
  };
  Payment.findOne = (q) => chain(db.payments.find((p) => matches(p, q)) || null);
  Payment.find = (q) => chain(db.payments.filter((p) => matches(p, q)));
  Payment.findOneAndUpdate = async (q, update) => {
    const doc = db.payments.find((p) => matches(p, q));
    if (!doc) return null;
    applyUpdate(doc, update);
    return doc;
  };
  Payment.updateOne = async (q, update) => {
    const doc = db.payments.find((p) => matches(p, q));
    if (doc) applyUpdate(doc, update);
  };

  Counter.findOneAndUpdate = async (q) => {
    const seq = (db.counters.get(q._id) || 0) + 1;
    db.counters.set(q._id, seq);
    return { seq };
  };

  Service.find = (q) => chain([{ _id: SERVICE_ID, clinic: CLINIC_ID, name: "Consultation", price: 50000, taxRate: 0, code: "999311" }].filter((s) => !q._id || q._id.$in.includes(s._id)));
  Service.findOne = async (q) => (String(q._id) === SERVICE_ID ? { _id: SERVICE_ID } : null);
  Patient.findOne = (q) =>
    chain(
      String(q._id) === PATIENT_ID && String(q.clinic) === CLINIC_ID
        ? { _id: PATIENT_ID, clinic: CLINIC_ID, name: "Asha Rao", phone: "+919876543210", email: "asha@example.com", language: "en", messagingOptOut: false, unsubscribeToken: "t".repeat(32) }
        : null
    );
  Patient.find = () => chain([]);
  Doctor.findOne = (q) => chain(String(q._id) === DOCTOR_ID ? { _id: DOCTOR_ID, name: "House" } : null);
  Appointment.findOne = async (q) =>
    String(q._id) === APPT_ID && String(q.clinic) === CLINIC_ID ? { _id: APPT_ID, clinic: CLINIC_ID, patient: PATIENT_ID, doctor: DOCTOR_ID, status: "completed" } : null;
}

let server, base;
const realFetch = global.fetch;
const rzpCalls = [];
const emails = [];
let rzpState = {};

test.before(async () => {
  Doctor.findById = (id) => ({ select: async () => Object.values(users).find((u) => u._id === id) || null });
  Clinic.findById = (id) => chain(String(id) === CLINIC_ID ? clinic : null);
  AuditLog.create = async (e) => db.audit.push(e);
  MessageLog.create = async (m) => db.messages.push(m);
  installDb();

  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.razorpay.com")) {
      const path = u.replace("https://api.razorpay.com/v1", "");
      rzpCalls.push({ path, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : undefined });
      const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
      if (path === "/orders" && opts.method === "POST") return json({ id: "order_1" });
      if (path.startsWith("/orders/")) return json({ id: path.split("/")[2], notes: rzpState.orderNotes ?? { invoiceId: rzpState.invoiceId } });
      if (path.endsWith("/capture")) return json({ id: path.split("/")[2], status: "captured" });
      if (path.startsWith("/payments/")) return json({ id: path.split("/")[2], order_id: rzpState.paymentOrderId ?? "order_1", status: rzpState.paymentStatus ?? "captured", amount: rzpState.paymentAmount, currency: "INR", method: "upi" });
    }
    if (u.includes("api.resend.com")) {
      emails.push(JSON.parse(opts.body));
      return { ok: true, status: 200, json: async () => ({ id: "email_1" }), headers: new Headers() };
    }
    return realFetch(url, opts);
  };
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => {
  global.fetch = realFetch;
  server.close();
});
test.beforeEach(() => {
  installDb();
  rzpCalls.length = 0;
  emails.length = 0;
  rzpState = {};
});

const call = (path, { method = "GET", as, body, headers = {}, raw } = {}) =>
  realFetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${tokenFor(users[as])}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });

const line = (over = {}) => ({ description: "Consultation", quantity: 1, unitPrice: 50000, taxRate: 0, ...over });
async function makeInvoice(over = {}, as = "staff") {
  const res = await call("/billing/invoices", { method: "POST", as, body: { patient: PATIENT_ID, lines: [line()], issue: true, ...over } });
  assert.equal(res.status, 201, await res.clone().text());
  return res.json();
}

test("billing needs a signed-in account, and the route has role rules", async () => {
  assert.equal((await call("/billing/invoices")).status, 401);
  assert.equal((await call("/billing/services")).status, 401);
  assert.equal((await call("/billing/reports/revenue", { as: "staff" })).status, 403);
  assert.equal((await call("/billing/reports/revenue", { as: "doctor" })).status, 403);
  assert.equal((await call("/billing/export/invoices.csv", { as: "staff" })).status, 403);
  assert.equal((await call("/billing/services", { method: "POST", as: "staff", body: { name: "X", price: 100 } })).status, 403);
});

test("creating an invoice: totals come from the server and service defaults fill the form", async () => {
  const res = await call("/billing/invoices", {
    method: "POST",
    as: "staff",
    body: { patient: PATIENT_ID, lines: [{ service: SERVICE_ID, quantity: 2 }], total: 1, taxTotal: 999999, amountPaid: 99999, status: "paid" },
  });
  assert.equal(res.status, 201);
  const inv = await res.json();
  assert.equal(inv.status, "draft"); // client cannot pick the status
  assert.equal(inv.amountPaid, 0);
  assert.equal(inv.total, 100000); // 2 x 500.00 from the service price, not the bogus total
  assert.equal(inv.lines[0].description, "Consultation");
  assert.equal(inv.lines[0].code, "999311");
  assert.equal(inv.number, undefined); // draft: no number yet
  assert.equal(inv.currency, "INR");
  assert.equal(inv.totalInWords, "Rupees One Thousand Only");
  assert.equal(inv.payLink, undefined); // a draft cannot be paid yet, so it has no pay link
});

test("invoices are created only for patients, doctors and appointments of this clinic", async () => {
  const post = (b) => call("/billing/invoices", { method: "POST", as: "staff", body: { lines: [line()], ...b } });
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ patient: "bad" })).status, 400);
  assert.equal((await post({ patient: "507f1f77bcf86cd799439999" })).status, 404); // not in this clinic
  assert.equal((await post({ patient: PATIENT_ID, doctor: "507f1f77bcf86cd799439999" })).status, 404);
  assert.equal((await post({ patient: PATIENT_ID, appointment: "507f1f77bcf86cd799439999" })).status, 404);
  assert.equal((await post({ patient: PATIENT_ID, lines: [] })).status, 400);
  assert.equal((await post({ patient: PATIENT_ID, lines: [line({ unitPrice: 10.5 })] })).status, 400);
  assert.equal((await post({ patient: PATIENT_ID, lines: [line({ service: "507f1f77bcf86cd799439998" })] })).status, 400);
  assert.equal((await post({ patient: PATIENT_ID, notes: "x".repeat(1001) })).status, 400);

  const billed = await post({ patient: PATIENT_ID, appointment: APPT_ID });
  assert.equal(billed.status, 201);
  assert.equal((await billed.json()).doctor, DOCTOR_ID); // taken from the appointment
  assert.equal((await post({ patient: PATIENT_ID, appointment: APPT_ID })).status, 409); // no double billing
});

test("issuing gives gap-free numbers, freezes details and cannot be repeated", async () => {
  const a = await makeInvoice();
  const b = await makeInvoice();
  const fy = financialYear(new Date(), "Asia/Kolkata", "IN").short;
  assert.equal(a.number, `INV/${fy}/00001`);
  assert.equal(b.number, `INV/${fy}/00002`);
  assert.ok(a.number.length <= 16);
  assert.equal(a.status, "unpaid");
  assert.equal(a.snapshot.clinicName, "Sunrise Clinic");
  assert.equal(a.snapshot.taxId, "22AAAAA0000A1Z5");
  assert.equal(a.snapshot.patientName, "Asha Rao");
  assert.ok(new Date(a.dueDate) > new Date(a.issueDate)); // clinic's 7 day terms
  assert.ok(a.payLink.includes(`/pay/${a.payToken}`));

  const again = await call(`/billing/invoices/${a._id}/issue`, { method: "POST", as: "staff" });
  assert.equal(again.status, 409);
  assert.equal(db.counters.size, 1);
  assert.equal([...db.counters.values()][0], 2); // the failed second issue did not use a number
});

test("GST: CGST/SGST by default, IGST for inter-state, and nothing for clinics that do not use the split", async () => {
  const intra = await makeInvoice({ lines: [line({ taxRate: 18 })] });
  assert.equal(intra.total, 59000);
  assert.equal(intra.cgstTotal, 4500);
  assert.equal(intra.sgstTotal, 4500);
  assert.equal(intra.igstTotal, 0);

  const inter = await makeInvoice({ lines: [line({ taxRate: 18 })], interState: true });
  assert.equal(inter.igstTotal, 9000);
  assert.equal(inter.cgstTotal + inter.sgstTotal, 0);

  clinic.billing.gstSplit = false;
  try {
    const plain = await makeInvoice({ lines: [line({ taxRate: 18 })], interState: true });
    assert.equal(plain.taxTotal, 9000);
    assert.equal(plain.igstTotal + plain.cgstTotal + plain.sgstTotal, 0);
  } finally {
    clinic.billing.gstSplit = true;
  }
});

test("only drafts can be edited or deleted", async () => {
  const draft = await (await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } })).json();
  const edited = await call(`/billing/invoices/${draft._id}`, { method: "PUT", as: "staff", body: { lines: [line({ quantity: 3 })], notes: "Follow-up" } });
  assert.equal(edited.status, 200);
  const e = await edited.json();
  assert.equal(e.total, 150000);
  assert.equal(e.notes, "Follow-up");

  const issued = await (await call(`/billing/invoices/${draft._id}`, { method: "PUT", as: "staff", body: { issue: true } })).json();
  assert.ok(issued.number);
  assert.equal((await call(`/billing/invoices/${draft._id}`, { method: "PUT", as: "staff", body: { lines: [line()] } })).status, 409);
  assert.equal((await call(`/billing/invoices/${draft._id}`, { method: "DELETE", as: "staff" })).status, 409);

  const d2 = await (await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } })).json();
  assert.equal((await call(`/billing/invoices/${d2._id}`, { method: "DELETE", as: "staff" })).status, 200);
  assert.equal((await call(`/billing/invoices/${d2._id}`, { as: "staff" })).status, 404);
});

test("payments: partial, full, never more than the balance, and only on issued invoices", async () => {
  const inv = await makeInvoice(); // 500.00
  const pay = (id, body) => call(`/billing/invoices/${id}/payments`, { method: "POST", as: "staff", body });

  assert.equal((await pay(inv._id, { amount: 0, method: "cash" })).status, 400);
  assert.equal((await pay(inv._id, { amount: 10.5, method: "cash" })).status, 400);
  assert.equal((await pay(inv._id, { amount: 100, method: "bitcoin" })).status, 400);
  assert.equal((await pay(inv._id, { amount: 100, method: "online" })).status, 400); // only Razorpay creates these
  assert.equal((await pay(inv._id, { amount: 100, method: "cash", receivedAt: "2999-01-01" })).status, 400);
  assert.equal((await pay(inv._id, { amount: 50001, method: "cash" })).status, 409);

  const first = await pay(inv._id, { amount: 20000, method: "upi", reference: "UPI123" });
  assert.equal(first.status, 201);
  assert.equal((await first.json()).invoice.status, "partial");

  const second = await (await pay(inv._id, { amount: 30000, method: "cash" })).json();
  assert.equal(second.invoice.status, "paid");
  assert.equal(second.invoice.balance, 0);
  assert.equal((await pay(inv._id, { amount: 1, method: "cash" })).status, 409); // already paid

  const draft = await (await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } })).json();
  assert.equal((await pay(draft._id, { amount: 100, method: "cash" })).status, 409);

  const detail = await (await call(`/billing/invoices/${inv._id}`, { as: "staff" })).json();
  assert.equal(detail.payments.length, 2);
  assert.equal(detail.amountPaid, 50000);
});

test("two payments at the same moment can never overpay an invoice", async () => {
  const inv = await makeInvoice();
  const results = await Promise.all([40000, 40000].map((amount) => call(`/billing/invoices/${inv._id}/payments`, { method: "POST", as: "staff", body: { amount, method: "cash" } })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const detail = await (await call(`/billing/invoices/${inv._id}`, { as: "staff" })).json();
  assert.equal(detail.amountPaid, 40000);
  assert.ok(detail.amountPaid <= detail.total);
  assert.equal(db.payments.filter((p) => p.status === "received").length, 1);
});

test("the database guard stops a stale read from overpaying (two cashiers, one invoice)", async () => {
  const { applyPayment } = require("../utils/payments");
  const inv = await makeInvoice(); // 500.00
  // Both cashiers loaded the invoice while nothing was paid, then each takes 400.00
  const staleA = await Invoice.findOne({ _id: inv._id });
  const staleB = await Invoice.findOne({ _id: inv._id });
  assert.equal(staleA.amountPaid, 0);
  assert.equal(staleB.amountPaid, 0);

  await applyPayment({ invoice: staleA, amount: 40000, method: "cash" });
  await assert.rejects(() => applyPayment({ invoice: staleB, amount: 40000, method: "cash" }), (e) => e.status === 409);

  assert.equal(db.invoices[0].amountPaid, 40000); // never more than the total
  assert.deepEqual(db.payments.map((p) => p.status).sort(), ["received", "reversed"]); // the refused one is kept, marked reversed

  // an ONLINE payment that loses the same race is never refused (the money already left the patient)
  const staleC = await Invoice.findOne({ _id: inv._id });
  staleC.amountPaid = 0; // stale view
  const r = await applyPayment({ invoice: staleC, amount: 40000, method: "online", online: true, razorpay: { orderId: "o", paymentId: "p_race" } });
  assert.equal(r.unapplied, true);
  assert.equal(db.invoices[0].amountPaid, 40000);
  assert.equal(db.payments.find((p) => p.razorpay?.paymentId === "p_race").status, "unapplied");
});

test("reversing a payment and voiding an invoice are admin-only and keep the history", async () => {
  const inv = await makeInvoice();
  const paid = await (await call(`/billing/invoices/${inv._id}/payments`, { method: "POST", as: "staff", body: { amount: 50000, method: "cash" } })).json();
  const paymentId = paid.payment._id;

  assert.equal((await call(`/billing/payments/${paymentId}/reverse`, { method: "POST", as: "staff", body: { reason: "typo" } })).status, 403);
  assert.equal((await call(`/billing/invoices/${inv._id}/void`, { method: "POST", as: "staff", body: { reason: "x" } })).status, 403);

  // cannot void while money is recorded
  assert.equal((await call(`/billing/invoices/${inv._id}/void`, { method: "POST", as: "admin", body: { reason: "wrong patient" } })).status, 409);

  assert.equal((await call(`/billing/payments/${paymentId}/reverse`, { method: "POST", as: "admin", body: {} })).status, 400); // reason required
  const rev = await call(`/billing/payments/${paymentId}/reverse`, { method: "POST", as: "admin", body: { reason: "Entered twice" } });
  assert.equal(rev.status, 200);
  const r = await rev.json();
  assert.equal(r.invoice.status, "unpaid");
  assert.equal(r.invoice.amountPaid, 0);
  assert.equal(db.payments.length, 1); // still there, marked reversed
  assert.equal(db.payments[0].status, "reversed");
  assert.equal((await call(`/billing/payments/${paymentId}/reverse`, { method: "POST", as: "admin", body: { reason: "again" } })).status, 409);

  assert.equal((await call(`/billing/invoices/${inv._id}/void`, { method: "POST", as: "admin", body: {} })).status, 400);
  const voided = await call(`/billing/invoices/${inv._id}/void`, { method: "POST", as: "admin", body: { reason: "Wrong patient" } });
  assert.equal(voided.status, 200);
  assert.equal((await voided.json()).status, "void");
  assert.equal((await call(`/billing/invoices/${inv._id}/payments`, { method: "POST", as: "staff", body: { amount: 100, method: "cash" } })).status, 409);

  // the number is never reused
  const next = await makeInvoice();
  assert.ok(next.number.endsWith("00002"));
  assert.ok(db.audit.some((a) => a.entity === "invoice" && /Voided/.test(a.summary)));
});

test("another clinic's invoices are invisible", async () => {
  const mine = await makeInvoice();
  db.invoices.push(mk({ _id: "507f1f77bcf86cd799439aaa", clinic: OTHER_CLINIC_ID, patient: PATIENT_ID, status: "unpaid", total: 100, amountPaid: 0, number: "X/1", lines: [], payToken: "z".repeat(40) }));
  assert.equal((await call("/billing/invoices/507f1f77bcf86cd799439aaa", { as: "admin" })).status, 404);
  assert.equal((await call("/billing/invoices/507f1f77bcf86cd799439aaa/payments", { method: "POST", as: "admin", body: { amount: 10, method: "cash" } })).status, 404);
  assert.equal((await call("/billing/invoices/507f1f77bcf86cd799439aaa/void", { method: "POST", as: "admin", body: { reason: "x" } })).status, 404);
  const list = await (await call("/billing/invoices", { as: "admin" })).json();
  assert.deepEqual(list.invoices.map((i) => i._id), [mine._id]);
  assert.equal(list.summary.billed, 50000);
  assert.ok(!JSON.stringify(list).includes(mine.payToken)); // pay tokens never appear in lists
});

test("the invoice list totals ignore drafts and voided invoices", async () => {
  await makeInvoice();
  const b = await makeInvoice();
  await call(`/billing/invoices/${b._id}/payments`, { method: "POST", as: "staff", body: { amount: 10000, method: "cash" } });
  const v = await makeInvoice();
  await call(`/billing/invoices/${v._id}/void`, { method: "POST", as: "admin", body: { reason: "dup" } });
  await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } });

  const list = await (await call("/billing/invoices", { as: "staff" })).json();
  assert.equal(list.invoices.length, 4);
  assert.deepEqual(list.summary, { count: 2, billed: 100000, paid: 10000, outstanding: 90000 });
  assert.equal((await call("/billing/invoices?status=nope", { as: "staff" })).status, 400);
  assert.equal((await call("/billing/invoices?patient=bad", { as: "staff" })).status, 400);
  assert.equal((await call("/billing/invoices?from=garbage", { as: "staff" })).status, 400);
});

test("emailing an invoice sends a link, and respects opt-out", async () => {
  const inv = await makeInvoice();
  const res = await call(`/billing/invoices/${inv._id}/send`, { method: "POST", as: "staff" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(emails.length, 1);
  assert.ok(JSON.stringify(emails[0].to).includes("asha@example.com"));
  assert.match(emails[0].subject, /Invoice INV\/.*00001 from Sunrise Clinic/);
  assert.ok(emails[0].html.includes(`/pay/${inv.payToken}`));
  assert.ok(db.invoices[0].sentAt);

  const draft = await (await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } })).json();
  assert.equal((await call(`/billing/invoices/${draft._id}/send`, { method: "POST", as: "staff" })).status, 409);

  const original = Patient.findOne;
  Patient.findOne = (q) => chain({ _id: PATIENT_ID, clinic: CLINIC_ID, name: "Asha", email: "a@x.co", messagingOptOut: true, preferredChannel: "email" });
  try {
    emails.length = 0;
    const optedOut = await call(`/billing/invoices/${inv._id}/send`, { method: "POST", as: "staff" });
    assert.equal(optedOut.status, 409);
    assert.equal(emails.length, 0);
  } finally {
    Patient.findOne = original;
  }
});

test("revenue report and invoice register export", async () => {
  const a = await makeInvoice({ lines: [line({ taxRate: 18 })] });
  await call(`/billing/invoices/${a._id}/payments`, { method: "POST", as: "staff", body: { amount: 20000, method: "upi" } });
  await makeInvoice();

  const res = await call("/billing/reports/revenue", { as: "admin" });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.equal(r.currency, "INR");
  assert.equal(r.gstSplit, true);
  assert.equal(r.totals.billed, 59000 + 50000);
  assert.equal(r.totals.collected, 20000);
  assert.equal(r.totals.outstanding, 109000 - 20000);
  assert.equal(r.totals.tax, 9000);
  assert.equal(r.taxSummary.totals.cgst, 4500);
  assert.equal(r.byMethod[0].method, "upi");

  assert.equal((await call("/billing/reports/revenue?from=2026-5-1", { as: "admin" })).status, 400);
  assert.equal((await call("/billing/reports/revenue?from=2026-02-01&to=2026-01-01", { as: "admin" })).status, 400);
  assert.equal((await call("/billing/reports/revenue?from=2020-01-01&to=2026-01-01", { as: "admin" })).status, 400);

  const csv = await call("/billing/export/invoices.csv", { as: "admin" });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  const text = await csv.text();
  assert.ok(text.includes("Invoice no,Date,Patient"));
  assert.ok(text.includes("Asha Rao"));
  assert.equal(text.trim().split("\r\n").length, 3);
});

// ---- The patient's pay link and Razorpay ----

const payPath = (inv, tail = "") => `/public/pay/${inv.payToken}${tail}`;

test("the pay page shows only the patient's own invoice", async () => {
  const inv = await makeInvoice({ lines: [line({ taxRate: 18 })] });
  const res = await call(payPath(inv));
  assert.equal(res.status, 200);
  const page = await res.json();
  assert.equal(page.number, inv.number);
  assert.equal(page.balance, 59000);
  assert.equal(page.canPayOnline, true);
  assert.equal(page.clinic.name, "Sunrise Clinic");
  const text = JSON.stringify(page);
  for (const secret of [inv.payToken, inv.patient, KEY_SECRET, "keySecret", "asha@example.com", "+919876543210"]) assert.ok(!text.includes(secret), `leaked ${secret}`);

  assert.equal((await call("/public/pay/not-a-token")).status, 404);
  assert.equal((await call(`/public/pay/${"0".repeat(40)}`)).status, 404);
  const draft = await (await call("/billing/invoices", { method: "POST", as: "staff", body: { patient: PATIENT_ID, lines: [line()] } })).json();
  assert.equal((await call(payPath(draft))).status, 404); // drafts are not payable
});

test("starting an online payment: the amount comes from the invoice, not from the browser", async () => {
  const inv = await makeInvoice();
  await call(`/billing/invoices/${inv._id}/payments`, { method: "POST", as: "staff", body: { amount: 10000, method: "cash" } });

  const res = await call(payPath(inv, "/order"), { method: "POST", body: { amount: 1 } });
  assert.equal(res.status, 200);
  const o = await res.json();
  assert.equal(o.amount, 40000); // balance only
  assert.equal(o.keyId, "rzp_test_abc123");
  assert.equal(o.orderId, "order_1");
  assert.ok(!JSON.stringify(o).includes(KEY_SECRET));

  const sent = rzpCalls[0];
  assert.equal(sent.body.amount, 40000);
  assert.equal(sent.body.currency, "INR");
  assert.equal(sent.body.notes.invoiceId, inv._id);
  assert.equal(sent.headers.Authorization, `Basic ${Buffer.from(`rzp_test_abc123:${KEY_SECRET}`).toString("base64")}`);

  clinic.billing.onlinePayments.enabled = false;
  try {
    assert.equal((await call(payPath(inv, "/order"), { method: "POST" })).status, 409);
  } finally {
    clinic.billing.onlinePayments.enabled = true;
  }
});

const sign = (orderId, paymentId, secret = KEY_SECRET) => crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

test("completing a payment: signature, Razorpay's own record, no double counting", async () => {
  const inv = await makeInvoice();
  rzpState = { invoiceId: inv._id, paymentAmount: 50000 };
  const verify = (body) => call(payPath(inv, "/verify"), { method: "POST", body });

  assert.equal((await verify({})).status, 400);
  assert.equal((await verify({ orderId: "order_1", paymentId: "pay_1", signature: "forged" })).status, 400);
  assert.equal(db.payments.length, 0);

  const ok = await verify({ orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") });
  assert.equal(ok.status, 200, await ok.clone().text());
  const body = await ok.json();
  assert.equal(body.status, "paid");
  assert.equal(body.balance, 0);
  assert.equal(db.payments.length, 1);
  assert.equal(db.payments[0].method, "online");
  assert.equal(db.payments[0].razorpay.paymentId, "pay_1");

  // the patient refreshes / the webhook also reports it: nothing is counted twice
  const again = await verify({ orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).duplicate, true);
  assert.equal(db.payments.length, 1);
  assert.equal(db.invoices[0].amountPaid, 50000);
});

test("a payment that does not match the invoice, order or status is refused", async () => {
  const inv = await makeInvoice();
  const other = await makeInvoice();
  const verify = (invoice, id = "pay_9") => call(payPath(invoice, "/verify"), { method: "POST", body: { orderId: "order_1", paymentId: id, signature: sign("order_1", id) } });

  rzpState = { invoiceId: other._id, paymentAmount: 50000 }; // the order was made for ANOTHER invoice
  assert.equal((await verify(inv)).status, 400);

  rzpState = { invoiceId: inv._id, paymentAmount: 50000, paymentOrderId: "order_2" }; // payment belongs to another order
  assert.equal((await verify(inv)).status, 400);

  rzpState = { invoiceId: inv._id, paymentAmount: 50000, paymentStatus: "failed" };
  assert.equal((await verify(inv)).status, 409);

  rzpState = { invoiceId: inv._id, paymentAmount: 50000, paymentStatus: "authorized" }; // gets captured
  assert.equal((await verify(inv)).status, 200);
  assert.ok(rzpCalls.some((c) => c.path.endsWith("/capture")));
  assert.equal(db.payments.length, 1);

  // wrong key / unconfigured clinic
  const original = clinic.billing.onlinePayments.keySecret;
  clinic.billing.onlinePayments.keySecret = encrypt("different-secret");
  try {
    rzpState = { invoiceId: other._id, paymentAmount: 50000 };
    assert.equal((await verify(other, "pay_10")).status, 400);
  } finally {
    clinic.billing.onlinePayments.keySecret = original;
  }
});

test("an online payment arriving after the invoice was settled is kept for a refund, not lost", async () => {
  const inv = await makeInvoice();
  await call(`/billing/invoices/${inv._id}/payments`, { method: "POST", as: "staff", body: { amount: 50000, method: "cash" } });
  rzpState = { invoiceId: inv._id, paymentAmount: 50000 };
  const res = await call(payPath(inv, "/verify"), { method: "POST", body: { orderId: "order_1", paymentId: "pay_late", signature: sign("order_1", "pay_late") } });
  assert.equal(res.status, 200);
  assert.equal(db.invoices[0].amountPaid, 50000); // not paid twice
  const stray = db.payments.find((p) => p.razorpay?.paymentId === "pay_late");
  assert.equal(stray.status, "unapplied");
  assert.match(stray.note, /Refund/);
});

test("Razorpay webhook: signed per clinic, idempotent, ignores everything else", async () => {
  const inv = await makeInvoice();
  rzpState = { invoiceId: inv._id, paymentAmount: 50000 };
  const event = (name = "payment.captured", id = "pay_w1") => ({ event: name, payload: { payment: { entity: { id, order_id: "order_1", amount: 50000, status: "captured" } } } });
  const send = (body, { secret = WEBHOOK_SECRET, clinicId = CLINIC_ID, signature } = {}) => {
    const raw = JSON.stringify(body);
    return call(`/webhooks/razorpay/${clinicId}`, { method: "POST", raw, headers: { "x-razorpay-signature": signature ?? crypto.createHmac("sha256", secret).update(raw).digest("hex") } });
  };

  assert.equal((await send(event(), { signature: "bad" })).status, 400);
  assert.equal((await send(event(), { secret: "not-the-secret" })).status, 400);
  assert.equal((await send(event(), { clinicId: "nope" })).status, 404);
  assert.equal((await send(event(), { clinicId: OTHER_CLINIC_ID })).status, 404);
  assert.equal(db.payments.length, 0);

  assert.equal((await send(event("payment.failed"))).status, 200); // ignored
  assert.equal(db.payments.length, 0);

  assert.equal((await send(event())).status, 200);
  assert.equal(db.payments.length, 1);
  assert.equal(db.invoices[0].status, "paid");

  assert.equal((await send(event())).status, 200); // Razorpay retries: still one payment
  assert.equal(db.payments.length, 1);
  assert.equal(db.invoices[0].amountPaid, 50000);

  rzpState = { orderNotes: {}, paymentAmount: 50000 }; // an order that is not ours
  assert.equal((await send(event("payment.captured", "pay_w2"))).status, 200);
  assert.equal(db.payments.length, 1);
});

test("billing settings: validated, secrets write-only and encrypted", async () => {
  const put = (billing) => call("/clinic", { method: "PUT", as: "admin", body: { billing } });
  const fresh = () => {
    clinic.billing.onlinePayments = { enabled: false, keyId: "", keySet: false, webhookSet: false };
  };
  const saved = JSON.parse(JSON.stringify({ ...clinic.billing, onlinePayments: undefined }));
  const savedOnline = { ...clinic.billing.onlinePayments };
  fresh();
  try {
    assert.equal((await call("/clinic", { method: "PUT", as: "staff", body: { billing: { taxName: "VAT" } } })).status, 403);
    assert.equal((await put({ taxId: "NOT-A-GSTIN" })).status, 400);
    assert.equal((await put({ invoicePrefix: "TOOLONG" })).status, 400);
    assert.equal((await put({ invoicePrefix: "bad!" })).status, 400);
    assert.equal((await put({ dueDays: -1 })).status, 400);
    assert.equal((await put({ dueDays: 1.5 })).status, 400);
    assert.equal((await put({ terms: "x".repeat(501) })).status, 400);
    assert.equal((await put({ gstSplit: "yes" })).status, 400);
    assert.equal((await put({ defaultService: "507f1f77bcf86cd799439997" })).status, 404);
    assert.equal((await put({ onlinePayments: { keyId: "not_a_key" } })).status, 400);
    assert.equal((await put({ onlinePayments: { enabled: true } })).status, 400); // no keys yet

    const ok = await put({ taxId: "27aapfu0939f1zv", invoicePrefix: "clc", dueDays: 14, defaultService: SERVICE_ID, onlinePayments: { keyId: "rzp_live_Abc12345", keySecret: "my-live-secret", webhookSecret: "my-webhook-secret", enabled: true } });
    assert.equal(ok.status, 200, await ok.clone().text());
    const body = await ok.json();
    assert.equal(body.billing.taxId, "27AAPFU0939F1ZV");
    assert.equal(body.billing.invoicePrefix, "CLC");
    assert.equal(body.billing.onlinePayments.enabled, true);
    assert.equal(body.billing.onlinePayments.keySet, true);
    const text = JSON.stringify(body);
    assert.ok(!text.includes("my-live-secret") && !text.includes("my-webhook-secret") && !text.includes("keySecret"));

    // stored encrypted, and decryptable only by the server
    const stored = clinic.billing.onlinePayments;
    assert.ok(!stored.keySecret.includes("my-live-secret"));
    assert.equal(decrypt(stored.keySecret), "my-live-secret");
    assert.equal(decrypt(stored.webhookSecret), "my-webhook-secret");

    // leaving the secret fields empty keeps what is stored
    const keep = await put({ onlinePayments: { keyId: "rzp_live_Abc12345", keySecret: "", webhookSecret: "" } });
    assert.equal(keep.status, 200);
    assert.equal(decrypt(clinic.billing.onlinePayments.keySecret), "my-live-secret");

    const cleared = await put({ onlinePayments: { clear: true } });
    assert.equal((await cleared.json()).billing.onlinePayments.enabled, false);
    assert.equal(clinic.billing.onlinePayments.keySecret, undefined);
  } finally {
    Object.assign(clinic.billing, saved);
    clinic.billing.onlinePayments = savedOnline;
  }
});

test("the price list", async () => {
  Service.create = async (d) => ({ _id: "507f1f77bcf86cd799439777", ...d });
  const post = (b) => call("/billing/services", { method: "POST", as: "admin", body: b });
  assert.equal((await post({ name: "", price: 100 })).status, 400);
  assert.equal((await post({ name: "ECG", price: 100.5 })).status, 400);
  assert.equal((await post({ name: "ECG", price: -1 })).status, 400);
  assert.equal((await post({ name: "ECG", price: 100, taxRate: 150 })).status, 400);
  const ok = await post({ name: "ECG", price: 30000, taxRate: 5, code: "999316", clinic: OTHER_CLINIC_ID });
  assert.equal(ok.status, 201);
  const s = await ok.json();
  assert.equal(s.clinic, CLINIC_ID); // a client cannot create services in another clinic
  assert.equal(s.price, 30000);
});
