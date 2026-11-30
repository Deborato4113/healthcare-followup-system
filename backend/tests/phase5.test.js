// Phase 5 tests: password reset, sessions, two-step sign-in, the job queue, encrypted backups, CSV import
// and the API documentation. No MongoDB or network needed: models use tests/helpers/memdb.js and email
// sending is captured.
process.env.JWT_SECRET = "x".repeat(48);
process.env.MONGODB_URI = "mongodb://unused";
process.env.NODE_ENV = "production";
process.env.RESEND_API_KEY = "re_test_key";
process.env.RESEND_FROM_EMAIL = "clinic@example.com";
process.env.FRONTEND_URL = "https://clinic.example.com";
// Each test request comes from its own address (X-Forwarded-For), so the sign-in rate limits do not
// carry over between tests; one test below checks the limits themselves.
process.env.TRUST_PROXY = "1";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { ObjectId } = require("mongoose").mongo;

const { app } = require("../server");
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const Patient = require("../models/Patient");
const Job = require("../models/Job");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const { install } = require("./helpers/memdb");
const totp = require("../utils/totp");
const queue = require("../utils/queue");
const { scheduleRun, slotKey } = require("../jobs/reminderJobs");
const { parseCsv } = require("../utils/csvParse");
const { parseDob } = require("../utils/importPatients");
const { createBackup, readBackup, restoreBackup, pruneBackups } = require("../utils/backup");
const { routeList } = require("../utils/routeList");
const { buildSpec, OPS } = require("../docs/openapi");

// ================================ setup ================================
const CLINIC = "507f1f77bcf86cd7994391c1";
const OTHER = "507f1f77bcf86cd7994391c2";
const clinics = [
  { _id: CLINIC, name: "Sunrise Clinic", active: true, timezone: "Asia/Kolkata", country: "IN", currency: "INR", defaultCountryCode: "+91", settings: { defaultLanguage: "en", slotMinutes: 30, workingHours: [] }, billing: {}, publicBooking: {} },
  { _id: OTHER, name: "Other Clinic", active: true, timezone: "UTC", country: "GB", currency: "GBP", defaultCountryCode: "+44", settings: { slotMinutes: 30, workingHours: [] }, billing: {}, publicBooking: {} },
];
const db = { doctors: [], patients: [], jobs: [], notifications: [], audit: [] };
const PASSWORD = "correct-horse-battery";
let passwordHash;

async function seed() {
  for (const k of Object.keys(db)) db[k].length = 0;
  const base = { active: true, tokenVersion: 0, twoFactor: { enabled: false }, password: passwordHash };
  db.doctors.push(
    { ...base, _id: "507f1f77bcf86cd799439a01", clinic: CLINIC, name: "Asha Admin", email: "asha@example.com", role: "admin" },
    { ...base, _id: "507f1f77bcf86cd799439a02", clinic: CLINIC, name: "Dev Doctor", email: "dev@example.com", role: "doctor" },
    { ...base, _id: "507f1f77bcf86cd799439a03", clinic: CLINIC, name: "Second Admin", email: "second@example.com", role: "admin" },
    { ...base, _id: "507f1f77bcf86cd799439a04", clinic: OTHER, name: "Other Admin", email: "other@example.com", role: "admin" },
    { ...base, _id: "507f1f77bcf86cd799439a05", clinic: CLINIC, name: "Gone", email: "gone@example.com", role: "doctor", active: false }
  );
}
const ADMIN = "507f1f77bcf86cd799439a01";
const DOCTOR = "507f1f77bcf86cd799439a02";
const ADMIN2 = "507f1f77bcf86cd799439a03";
const OTHER_ADMIN = "507f1f77bcf86cd799439a04";
const docRow = (id) => db.doctors.find((d) => d._id === id);
const tokenFor = (id) => jwt.sign({ id, v: docRow(id).tokenVersion || 0 }, process.env.JWT_SECRET);

// Emails are captured instead of sent
const emails = [];
const realFetch = global.fetch;
let server;
let base;

test.before(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
  install(Doctor, db.doctors, { unique: [["email"]] });
  install(Patient, db.patients, { unique: [["clinic", "phone"]] });
  install(Job, db.jobs, { unique: [["uniqueKey"]] });
  install(Notification, db.notifications);
  install(AuditLog, db.audit);
  Clinic.findById = async (id) => clinics.find((c) => String(c._id) === String(id)) || null;
  Clinic.find = () => ({ select: () => ({ lean: async () => clinics.map((c) => ({ _id: c._id })) }) });

  global.fetch = async (url, opts = {}) => {
    if (String(url).includes("api.resend.com")) {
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
  await seed();
});

let ipSeq = 0;
const call = async (p, { method = "GET", token, body, ip } = {}) => {
  ipSeq += 1;
  const res = await realFetch(`${base}/api${p}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": ip || `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
const login = (email = "asha@example.com", password = PASSWORD) => call("/auth/login", { method: "POST", body: { email, password } });

// ================================ TOTP ================================

test("TOTP matches the RFC 6238 test vectors and base32 round-trips", () => {
  const secret = totp.base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  const vectors = { 59: "287082", 1111111109: "081804", 1111111111: "050471", 1234567890: "005924", 2000000000: "279037", 20000000000: "353130" };
  for (const [t, code] of Object.entries(vectors)) assert.equal(totp.totp(secret, Number(t) * 1000), code, `t=${t}`);
  const random = crypto.randomBytes(20);
  assert.deepEqual(totp.base32Decode(totp.base32Encode(random)), random);
  assert.equal(totp.generateSecret().length, 32);
});

test("TOTP accepts one step of clock drift, nothing more, and only 6 digits", () => {
  const secret = totp.generateSecret();
  const now = Date.now();
  assert.equal(totp.verifyTotp(secret, totp.totp(secret, now), { time: now }), totp.stepAt(now));
  assert.notEqual(totp.verifyTotp(secret, totp.totp(secret, now - 30000), { time: now }), null, "previous code still OK");
  assert.notEqual(totp.verifyTotp(secret, totp.totp(secret, now + 30000), { time: now }), null, "next code OK (phone clock ahead)");
  assert.equal(totp.verifyTotp(secret, totp.totp(secret, now - 90000), { time: now }), null, "90 seconds old: refused");
  assert.equal(totp.verifyTotp(secret, "12345", { time: now }), null);
  assert.equal(totp.verifyTotp(secret, "abcdef", { time: now }), null);
  assert.equal(totp.verifyTotp(null, "123456"), null);
  const url = totp.otpauthUrl({ secret, account: "a@b.com", issuer: "Sunrise Clinic" });
  assert.match(url, /^otpauth:\/\/totp\/Sunrise%20Clinic%3Aa%40b\.com\?secret=[A-Z2-7]+&issuer=Sunrise\+Clinic/);
});

test("recovery codes: ten, unique, readable, and matched loosely", () => {
  const codes = totp.generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.equal(totp.hashRecoveryCode(codes[0]), totp.hashRecoveryCode(` ${codes[0].toUpperCase().replace(/-/g, " ")} `));
});

// ================================ password reset ================================

test("forgot password: same answer for any address; one email, with a link whose token is stored only as a hash", async () => {
  const unknown = await call("/auth/forgot-password", { method: "POST", body: { email: "nobody@example.com" } });
  const known = await call("/auth/forgot-password", { method: "POST", body: { email: "Asha@Example.com " } });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.data, known.data, "the answer does not reveal whether the account exists");
  await settle();

  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].to, "asha@example.com");
  const token = emails[0].html.match(/reset-password\/([a-f0-9]{64})/)[1];
  assert.ok(emails[0].html.includes("https://clinic.example.com/reset-password/"));
  const row = docRow(ADMIN);
  assert.notEqual(row.resetTokenHash, token, "only the hash is stored");
  assert.equal(row.resetTokenHash, crypto.createHash("sha256").update(token).digest("hex"));

  // a second request within two minutes sends nothing
  await call("/auth/forgot-password", { method: "POST", body: { email: "asha@example.com" } });
  await settle();
  assert.equal(emails.length, 1);

  // deactivated accounts get nothing
  await call("/auth/forgot-password", { method: "POST", body: { email: "gone@example.com" } });
  await settle();
  assert.equal(emails.length, 1);
  assert.equal((await call("/auth/forgot-password", { method: "POST", body: { email: { $gt: "" } } })).status, 400);
});

test("reset password: works once, signs out every session, and the old password stops working", async () => {
  const oldToken = tokenFor(ADMIN);
  assert.equal((await call("/auth/me", { token: oldToken })).status, 200);
  await call("/auth/forgot-password", { method: "POST", body: { email: "asha@example.com" } });
  await settle();
  const resetToken = emails[0].html.match(/reset-password\/([a-f0-9]{64})/)[1];

  assert.equal((await call("/auth/reset-password", { method: "POST", body: { token: resetToken, password: "short" } })).status, 400);
  assert.equal((await call("/auth/reset-password", { method: "POST", body: { token: "f".repeat(64), password: "a-new-password-1" } })).status, 400);
  assert.equal((await call("/auth/reset-password", { method: "POST", body: { token: "../../etc", password: "a-new-password-1" } })).status, 400);

  const ok = await call("/auth/reset-password", { method: "POST", body: { token: resetToken, password: "a-new-password-1" } });
  assert.equal(ok.status, 200);
  assert.equal((await call("/auth/me", { token: oldToken })).status, 401, "existing sessions end");
  assert.equal((await login("asha@example.com", PASSWORD)).status, 401, "old password no longer works");
  assert.equal((await login("asha@example.com", "a-new-password-1")).status, 200);
  assert.equal((await call("/auth/reset-password", { method: "POST", body: { token: resetToken, password: "another-password-2" } })).status, 400, "the link works once");
  await settle();
  assert.ok(emails.some((e) => /password was changed/i.test(e.subject)), "the owner is told");
  assert.equal(docRow(ADMIN).resetTokenHash, undefined);
});

test("reset password: an expired link is refused", async () => {
  const token = "a".repeat(64);
  Object.assign(docRow(ADMIN), { resetTokenHash: crypto.createHash("sha256").update(token).digest("hex"), resetTokenExpires: new Date(Date.now() - 1000) });
  assert.equal((await call("/auth/reset-password", { method: "POST", body: { token, password: "a-new-password-1" } })).status, 400);
});

test("change password and sign out everywhere end other sessions", async () => {
  const t = tokenFor(ADMIN);
  assert.equal((await call("/auth/change-password", { method: "POST", token: t, body: { currentPassword: "wrong", newPassword: "a-new-password-1" } })).status, 400);
  assert.equal((await call("/auth/change-password", { method: "POST", token: t, body: { currentPassword: PASSWORD, newPassword: PASSWORD } })).status, 400);
  const changed = await call("/auth/change-password", { method: "POST", token: t, body: { currentPassword: PASSWORD, newPassword: "a-new-password-1" } });
  assert.equal(changed.status, 200);
  assert.equal((await call("/auth/me", { token: t })).status, 401, "the old token stops working");
  assert.equal((await call("/auth/me", { token: changed.data.token })).status, 200, "the new token works");

  assert.equal((await call("/auth/sign-out-everywhere", { method: "POST", token: changed.data.token })).status, 200);
  assert.equal((await call("/auth/me", { token: changed.data.token })).status, 401);
});

test("tokens from before this phase (no version) keep working until something changes", async () => {
  const legacy = jwt.sign({ id: ADMIN }, process.env.JWT_SECRET);
  assert.equal((await call("/auth/me", { token: legacy })).status, 200);
  docRow(ADMIN).tokenVersion = 1;
  assert.equal((await call("/auth/me", { token: legacy })).status, 401);
});

// ================================ two-step sign-in ================================

async function turnOn2fa(id = ADMIN) {
  const t = tokenFor(id);
  const setup = await call("/auth/2fa/setup", { method: "POST", token: t });
  assert.equal(setup.status, 200);
  const code = totp.totp(setup.data.secret);
  const enabled = await call("/auth/2fa/enable", { method: "POST", token: t, body: { code } });
  assert.equal(enabled.status, 200);
  docRow(id).twoFactor.lastStep = totp.stepAt() - 2; // let the tests use the current code once more
  return { secret: setup.data.secret, recoveryCodes: enabled.data.recoveryCodes };
}

test("2FA setup: QR code and secret; nothing changes until a correct code confirms it", async () => {
  const t = tokenFor(ADMIN);
  const setup = await call("/auth/2fa/setup", { method: "POST", token: t });
  assert.equal(setup.status, 200);
  assert.match(setup.data.qrSvg, /^<svg/);
  assert.match(setup.data.otpauthUrl, /^otpauth:\/\/totp\//);
  assert.equal(docRow(ADMIN).twoFactor.enabled, false);
  assert.notEqual(docRow(ADMIN).twoFactor.pendingSecret, setup.data.secret, "the secret is stored encrypted");
  assert.equal((await login()).data.token !== undefined, true, "still a normal sign-in");

  assert.equal((await call("/auth/2fa/enable", { method: "POST", token: t, body: { code: "000000" } })).status, 400);
  const ok = await call("/auth/2fa/enable", { method: "POST", token: t, body: { code: totp.totp(setup.data.secret) } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.recoveryCodes.length, 10);
  assert.equal(docRow(ADMIN).twoFactor.enabled, true);
  assert.ok(!docRow(ADMIN).twoFactor.recoveryCodes.includes(ok.data.recoveryCodes[0]), "recovery codes are stored hashed");
  assert.equal((await call("/auth/2fa/setup", { method: "POST", token: t })).status, 409, "cannot start again while on");
  const status = await call("/auth/2fa", { token: t });
  assert.deepEqual([status.data.enabled, status.data.recoveryCodesLeft], [true, 10]);
});

test("2FA setup expires after 30 minutes", async () => {
  const t = tokenFor(ADMIN);
  const setup = await call("/auth/2fa/setup", { method: "POST", token: t });
  docRow(ADMIN).twoFactor.pendingCreatedAt = new Date(Date.now() - 31 * 60 * 1000);
  assert.equal((await call("/auth/2fa/enable", { method: "POST", token: t, body: { code: totp.totp(setup.data.secret) } })).status, 400);
});

test("2FA sign-in: password gives a challenge, not a token; the code completes it, once", async () => {
  const { secret } = await turnOn2fa();
  const first = await login();
  assert.equal(first.status, 200);
  assert.equal(first.data.twoFactorRequired, true);
  assert.equal(first.data.token, undefined, "no token before the code");
  assert.equal((await call("/auth/me", { token: first.data.challenge })).status, 401, "the challenge is not a sign-in token");
  assert.equal((await login("asha@example.com", "wrong")).status, 401, "a wrong password still says nothing about 2FA");

  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: first.data.challenge, code: "000000" } })).status, 401);
  const code = totp.totp(secret);
  const done = await call("/auth/2fa/verify", { method: "POST", body: { challenge: first.data.challenge, code } });
  assert.equal(done.status, 200);
  assert.equal((await call("/auth/me", { token: done.data.token })).status, 200);
  assert.equal(done.data.twoFactorEnabled, true);

  const again = await login();
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: again.data.challenge, code } })).status, 401, "a code cannot be used twice");

  const forged = jwt.sign({ id: ADMIN, purpose: "2fa", v: 0 }, "some-other-secret-that-is-long-enough!!");
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: forged, code: totp.totp(secret) } })).status, 401);
  const expired = jwt.sign({ id: ADMIN, purpose: "2fa", v: 0, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET);
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: expired, code: totp.totp(secret) } })).status, 401);
  const normalToken = tokenFor(ADMIN);
  docRow(ADMIN).twoFactor.lastStep = totp.stepAt() - 2; // a fresh, unused code, so only the token type can fail it
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: normalToken, code: totp.totp(secret) } })).status, 401, "a sign-in token is not a challenge");
});

test("2FA: a recovery code works exactly once", async () => {
  const { recoveryCodes } = await turnOn2fa();
  const c1 = await login();
  const used = await call("/auth/2fa/verify", { method: "POST", body: { challenge: c1.data.challenge, code: recoveryCodes[3].toUpperCase() } });
  assert.equal(used.status, 200);
  assert.equal(used.data.recoveryCodesLeft, 9);
  const c2 = await login();
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: c2.data.challenge, code: recoveryCodes[3] } })).status, 401);
  assert.equal((await call("/auth/2fa", { token: used.data.token })).data.recoveryCodesLeft, 9);
});

test("2FA: five wrong codes lock the step for 15 minutes, even with the right code", async () => {
  const { secret } = await turnOn2fa();
  const c = await login();
  for (let i = 0; i < 5; i++) {
    assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: c.data.challenge, code: String(100000 + i) } })).status, 401);
  }
  const locked = await call("/auth/2fa/verify", { method: "POST", body: { challenge: c.data.challenge, code: totp.totp(secret) } });
  assert.equal(locked.status, 429);
  assert.ok(docRow(ADMIN).twoFactor.lockedUntil > new Date());
});

test("2FA: a password reset does not skip it, and a challenge from before the reset no longer works", async () => {
  const { secret } = await turnOn2fa();
  const before = await login();
  await call("/auth/forgot-password", { method: "POST", body: { email: "asha@example.com" } });
  await settle();
  const token = emails.find((e) => /reset/i.test(e.subject)).html.match(/reset-password\/([a-f0-9]{64})/)[1];
  await call("/auth/reset-password", { method: "POST", body: { token, password: "a-new-password-1" } });
  assert.equal((await call("/auth/2fa/verify", { method: "POST", body: { challenge: before.data.challenge, code: totp.totp(secret) } })).status, 401);
  const after = await login("asha@example.com", "a-new-password-1");
  assert.equal(after.data.twoFactorRequired, true, "still asks for the code");
});

test("2FA: turning it off needs the password and a code; new recovery codes replace the old ones", async () => {
  const { secret, recoveryCodes } = await turnOn2fa();
  const t = tokenFor(ADMIN);
  const fresh = await call("/auth/2fa/recovery-codes", { method: "POST", token: t, body: { password: PASSWORD, code: totp.totp(secret) } });
  assert.equal(fresh.status, 200);
  assert.ok(!fresh.data.recoveryCodes.includes(recoveryCodes[0]));

  assert.equal((await call("/auth/2fa/disable", { method: "POST", token: t, body: { password: "wrong", code: recoveryCodes[0] } })).status, 400);
  assert.equal((await call("/auth/2fa/disable", { method: "POST", token: t, body: { password: PASSWORD, code: recoveryCodes[0] } })).status, 400, "old recovery codes stopped working");
  assert.equal((await call("/auth/2fa/disable", { method: "POST", token: t, body: { password: PASSWORD, code: fresh.data.recoveryCodes[0] } })).status, 200);
  assert.equal(docRow(ADMIN).twoFactor.enabled, false);
  assert.equal(docRow(ADMIN).twoFactor.secret, undefined);
  assert.ok((await login()).data.token, "normal sign-in again");
});

test("admin can reset another account's 2FA in the same clinic only, and it signs them out", async () => {
  await turnOn2fa(DOCTOR);
  const doctorToken = tokenFor(DOCTOR);
  assert.equal((await call(`/doctors/${DOCTOR}/reset-2fa`, { method: "POST", token: tokenFor(ADMIN2) })).status, 200);
  assert.equal(docRow(DOCTOR).twoFactor.enabled, false);
  assert.equal((await call("/auth/me", { token: doctorToken })).status, 401, "signed out");
  await settle();
  assert.ok(emails.some((e) => e.to === "dev@example.com" && /turned off/i.test(e.subject)), "the owner is told by email");
  assert.ok(db.notifications.some((n) => /turned off two-step/.test(n.title)), "other admins see an alert");

  await turnOn2fa(DOCTOR);
  assert.equal((await call(`/doctors/${DOCTOR}/reset-2fa`, { method: "POST", token: tokenFor(OTHER_ADMIN) })).status, 404, "another clinic's admin cannot");
  assert.equal((await call(`/doctors/${ADMIN}/reset-2fa`, { method: "POST", token: tokenFor(DOCTOR) })).status, 403, "a doctor cannot");
  assert.equal((await call(`/doctors/${ADMIN}/reset-2fa`, { method: "POST", token: tokenFor(ADMIN) })).status, 400, "not on yourself");
  assert.equal((await call(`/doctors/${DOCTOR}/sign-out`, { method: "POST", token: tokenFor(ADMIN) })).status, 200);
  assert.equal((await call(`/doctors/${DOCTOR}/sign-out`, { method: "POST", token: tokenFor(OTHER_ADMIN) })).status, 404);
});

test("security fields are hidden by default and left out of the team list", () => {
  // (The stand-in database ignores select(), so check the schema and the controller's projection directly.)
  for (const field of ["secret", "pendingSecret", "pendingCreatedAt", "recoveryCodes", "lastStep", "failedAttempts", "lockedUntil"]) {
    assert.equal(Doctor.schema.path(`twoFactor.${field}`).options.select, false, `twoFactor.${field}`);
  }
  for (const field of ["resetTokenHash", "resetTokenExpires", "resetRequestedAt"]) assert.equal(Doctor.schema.path(field).options.select, false, field);
  assert.match(fs.readFileSync(path.join(__dirname, "../controllers/doctorController.js"), "utf8"), /SAFE_FIELDS = "-password -tokenVersion"/);
});

test("rate limits: reset emails and 2FA codes from one address are capped", async () => {
  const ip = "203.0.113.7";
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await call("/auth/forgot-password", { method: "POST", ip, body: { email: `x${i}@example.com` } })).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await call("/auth/2fa/verify", { method: "POST", ip, body: { challenge: "x", code: "123456" } })).status);
  assert.equal(codes[9], 401);
  assert.equal(codes[10], 429);
});

// ================================ job queue ================================

test("queue: a unique key is queued once; a job runs and records its result", async () => {
  queue.registerHandler("t.ok", async (payload) => ({ doubled: payload.n * 2 }));
  assert.ok(await queue.enqueue("t.ok", { n: 21 }, { uniqueKey: "t.ok:1" }));
  assert.equal(await queue.enqueue("t.ok", { n: 99 }, { uniqueKey: "t.ok:1" }), null, "second copy ignored");
  const done = await queue.runNext();
  assert.equal(done.status, "done");
  assert.deepEqual(done.result, { doubled: 42 });
  assert.equal(done.attempts, 1);
  assert.ok(done.expireAt > new Date(), "finished jobs clean themselves up later");
  assert.equal(await queue.runNext(), null, "nothing else due");
});

test("queue: failures are retried with growing waits, then marked failed and reported", async () => {
  let calls = 0;
  const failedSeen = [];
  queue.onJobFailed(async (job) => failedSeen.push(job.name));
  queue.registerHandler("t.flaky", async () => {
    calls += 1;
    throw new Error(`boom ${calls}`);
  });
  const origError = console.error;
  console.error = () => {};
  try {
    await queue.enqueue("t.flaky", {}, { maxAttempts: 3 });
    const first = await queue.runNext();
    assert.equal(first.status, "queued");
    assert.equal(first.lastError, "boom 1");
    assert.ok(first.runAt > new Date(Date.now() + 20000), "waits about 30 s before the retry");
    assert.equal(await queue.runNext(), null, "not due yet");

    const later = (ms) => new Date(Date.now() + ms);
    const second = await queue.runNext(later(31000));
    assert.equal(second.status, "queued");
    assert.ok(second.runAt - Date.now() > 50000, "then about a minute");
    const third = await queue.runNext(later(10 * 60000));
    assert.equal(third.status, "failed");
    assert.equal(third.attempts, 3);
    assert.equal(calls, 3);
    assert.ok(failedSeen.includes("t.flaky"));
  } finally {
    console.error = origError;
  }
  assert.deepEqual([1, 2, 3, 4, 8, 20].map((n) => queue.backoffMs(n) / 1000), [30, 60, 120, 240, 3600, 3600]);
});

test("queue: unknown jobs fail at once; a job whose worker died is taken over; two workers never share a job", async () => {
  await queue.enqueue("t.nobody", {});
  const unknown = await queue.runNext();
  assert.equal(unknown.status, "failed");
  assert.match(unknown.lastError, /No handler/);

  queue.registerHandler("t.slow", async () => "finished");
  const job = await queue.enqueue("t.slow", {});
  const claimed = await queue.claimNext();
  assert.equal(String(claimed._id), String(job._id));
  assert.equal(await queue.claimNext(), null, "already taken");

  // The worker holding it "dies": once its lock has passed, another run picks it up
  const row = db.jobs.find((j) => String(j._id) === String(job._id));
  row.lockedUntil = new Date(Date.now() - 1000);
  const taken = await queue.runNext();
  assert.equal(taken.status, "done");
  assert.equal(taken.attempts, 2);
});

test("queue: an admin retry puts a failed job back; other jobs cannot be retried", async () => {
  await queue.enqueue("t.nobody2", {});
  const failed = await queue.runNext();
  queue.registerHandler("t.nobody2", async () => "ok now");
  const retried = await queue.retryJob(failed._id);
  assert.equal(retried.status, "queued");
  assert.equal(retried.attempts, 0);
  assert.equal((await queue.runNext()).status, "done");
  assert.equal(await queue.retryJob(failed._id), null, "a finished job is not retried");
});

test("scheduling: several server instances queue the same time slot only once", async () => {
  const at = new Date("2026-11-28T10:30:12Z");
  await Promise.all([scheduleRun("reminders", at), scheduleRun("reminders", at), scheduleRun("reminders", new Date("2026-11-28T10:30:55Z"))]);
  assert.equal(db.jobs.filter((j) => j.name === "reminders").length, 1);
  assert.equal(slotKey("reminders", at), "reminders:2026-11-28T10:30:00.000Z");
  await scheduleRun("reminders", new Date("2026-11-28T11:00:00Z"));
  assert.equal(db.jobs.filter((j) => j.name === "reminders").length, 2);
});

test("jobs page: admins see their clinic's and system jobs, can retry failed ones; others cannot", async () => {
  db.jobs.push(
    { _id: "507f1f77bcf86cd799439b01", name: "reminders", status: "done", createdAt: new Date(), attempts: 1, maxAttempts: 3, result: { ok: true } },
    { _id: "507f1f77bcf86cd799439b02", name: "backup", status: "failed", createdAt: new Date(), attempts: 3, maxAttempts: 3, lastError: "disk full" },
    { _id: "507f1f77bcf86cd799439b03", name: "reminders", clinic: OTHER, status: "failed", createdAt: new Date(), attempts: 3, maxAttempts: 3 }
  );
  const list = await call("/jobs", { token: tokenFor(ADMIN) });
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 2, "another clinic's job is not shown");
  assert.equal(list.data.failed, 1);
  assert.equal(list.data.items.find((j) => j.name === "backup").label, "Encrypted backup");
  assert.equal((await call("/jobs?status=failed", { token: tokenFor(ADMIN) })).data.total, 1);
  assert.equal((await call("/jobs?status=weird", { token: tokenFor(ADMIN) })).status, 400);

  assert.equal((await call("/jobs/507f1f77bcf86cd799439b03/retry", { method: "POST", token: tokenFor(ADMIN) })).status, 404, "not another clinic's");
  assert.equal((await call("/jobs/507f1f77bcf86cd799439b01/retry", { method: "POST", token: tokenFor(ADMIN) })).status, 404, "not a finished one");
  const retried = await call("/jobs/507f1f77bcf86cd799439b02/retry", { method: "POST", token: tokenFor(ADMIN) });
  assert.equal(retried.status, 200);
  assert.equal(retried.data.status, "queued");
  assert.equal((await call("/jobs", { token: tokenFor(DOCTOR) })).status, 403);
});

test("a job that fails for good alerts the admins (once, not every time)", async () => {
  const { alertAdminsOfFailedJob } = require("../controllers/jobController");
  await alertAdminsOfFailedJob({ name: "backup", lastError: "disk full" });
  await alertAdminsOfFailedJob({ name: "backup", lastError: "disk full" });
  const alerts = db.notifications.filter((n) => /Encrypted backup/.test(n.title));
  assert.equal(alerts.length, 2, "one per clinic, the repeat is skipped");
  assert.deepEqual(alerts[0].roles, ["admin"]);
});

// ================================ CSV import ================================

test("CSV reading: quotes, commas and line breaks in fields, Excel's BOM, CRLF, semicolons and tabs", () => {
  const { rows } = parseCsv('﻿name,notes\r\n"Rao, Asha","said ""hello""\r\nthen left"\r\n\r\nBen,\n');
  assert.deepEqual(rows, [["name", "notes"], ["Rao, Asha", 'said "hello"\r\nthen left'], ["Ben", ""]]);
  assert.equal(parseCsv("name;phone\nA;1").delimiter, ";");
  assert.deepEqual(parseCsv("name;phone\nA;1").rows[1], ["A", "1"]);
  assert.equal(parseCsv("name\tphone\nA\t1").delimiter, "\t");
  assert.throws(() => parseCsv('name\n"open'), /never closed/);
  assert.throws(() => parseCsv("h\n1\n2\n3", { maxRows: 3 }), /more than 2 rows/);
});

test("dates of birth: day-first and ISO; impossible or future dates refused", () => {
  assert.equal(parseDob("31/01/1990").toISOString().slice(0, 10), "1990-01-31");
  assert.equal(parseDob("1990-01-31").toISOString().slice(0, 10), "1990-01-31");
  assert.equal(parseDob("5.3.1985").toISOString().slice(0, 10), "1985-03-05");
  assert.equal(parseDob(""), undefined);
  assert.equal(parseDob("31/02/1990"), null);
  assert.equal(parseDob("01/01/2999"), null);
  assert.equal(parseDob("Jan 5"), null);
});

const CSV = [
  "Full Name,Mobile,Email,Date of Birth,Sex,Blood Group,Allergies,Opted out,Favourite colour",
  "Asha Rao,98765 43210,asha@example.com,31/01/1990,F,O+,Penicillin; Peanuts,no,blue",
  "Ravi Kumar,+91 98765 43211,ravi@example.com,,M,,,yes,",
  "No Email,9876543212,,,,,,,",
  "Bad Date,9876543213,bad@example.com,31/02/1990,,,,,",
  "Asha Again,9876543210,again@example.com,,,,,,", // same phone as row 2
  "Existing,9876543299,existing@example.com,,,,,,", // already a patient
  "Odd Gender,9876543214,odd@example.com,,zebra,,,,",
].join("\n");

test("import (check only): finds errors, duplicates and existing patients; saves nothing", async () => {
  db.patients.push({ _id: "507f1f77bcf86cd799439c01", clinic: CLINIC, name: "Existing Person", phone: "+919876543299", email: "e@example.com" });
  const r = await call("/import/patients", { method: "POST", token: tokenFor(ADMIN), body: { csv: CSV } });
  assert.equal(r.status, 200);
  assert.equal(r.data.dryRun, true);
  assert.deepEqual([r.data.rows, r.data.ready, r.data.errors, r.data.duplicates], [7, 2, 3, 2]);
  assert.deepEqual(r.data.unknownColumns, ["Favourite colour"]);
  const byRow = Object.fromEntries(r.data.problems.map((p) => [p.row, p.message]));
  assert.match(byRow[4], /Email is missing/);
  assert.match(byRow[5], /Date of birth "31\/02\/1990"/);
  assert.match(byRow[6], /Same phone number as row 2/);
  assert.match(byRow[7], /Already a patient \(Existing Person\)/);
  assert.match(byRow[8], /Gender "zebra"/);
  assert.deepEqual(r.data.preview.map((p) => p.phone), ["+919876543210", "+919876543211"]);
  assert.equal(db.patients.length, 1, "nothing saved");
});

test("import: saves the valid rows exactly as the form would, and records it in the audit log", async () => {
  const r = await call("/import/patients", { method: "POST", token: tokenFor(ADMIN), body: { csv: CSV, dryRun: false } });
  assert.equal(r.status, 201);
  assert.equal(r.data.imported, 3, "Asha, Ravi and Existing (not yet a patient here)");
  const asha = db.patients.find((p) => p.name === "Asha Rao");
  assert.equal(asha.phone, "+919876543210");
  assert.equal(String(asha.clinic), CLINIC);
  assert.equal(asha.gender, "female");
  assert.deepEqual(asha.allergies, ["Penicillin", "Peanuts"]);
  assert.equal(new Date(asha.dob).toISOString().slice(0, 10), "1990-01-31");
  assert.equal(asha.messagingOptOut, false);
  const ravi = db.patients.find((p) => p.name === "Ravi Kumar");
  assert.equal(ravi.messagingOptOut, true);
  assert.equal(ravi.optedOutVia, "staff");
  await settle(); // the audit log is written in the background
  assert.ok(db.audit.some((a) => a.action === "import" && /Imported 3 patient/.test(a.summary)));

  // importing the same file again adds nobody
  const again = await call("/import/patients", { method: "POST", token: tokenFor(ADMIN), body: { csv: CSV, dryRun: false } });
  assert.equal(again.data.imported, 0);
});

test("import: rules and limits", async () => {
  const t = tokenFor(ADMIN);
  assert.equal((await call("/import/patients", { method: "POST", token: tokenFor(DOCTOR), body: { csv: CSV } })).status, 403, "admins only");
  assert.equal((await call("/import/patients", { method: "POST", body: { csv: CSV } })).status, 401);
  assert.equal((await call("/import/patients", { method: "POST", token: t, body: { csv: "" } })).status, 400);
  assert.equal((await call("/import/patients", { method: "POST", token: t, body: { csv: { $where: "1" } } })).status, 400);
  const noPhone = await call("/import/patients", { method: "POST", token: t, body: { csv: "name,email\nA,a@b.com" } });
  assert.equal(noPhone.status, 400);
  assert.match(noPhone.data.message, /phone/);
  assert.equal((await call("/import/patients", { method: "POST", token: t, body: { csv: "name,phone,email" } })).status, 400, "headings only");

  // A file bigger than the usual 100 KB request limit is accepted here
  const rows = ["name,phone,email,notes"];
  for (let i = 0; i < 600; i++) rows.push(`P${i},98${String(10000000 + i)},p${i}@example.com,${"x".repeat(250)}`);
  const big = await call("/import/patients", { method: "POST", token: t, body: { csv: rows.join("\n") } });
  assert.equal(big.status, 200);
  assert.equal(big.data.ready, 600);
  // ...but the other routes keep their 100 KB limit
  assert.equal((await call("/patients", { method: "POST", token: t, body: { name: "x".repeat(200000) } })).status, 413);
  // ...and there is a row limit
  const tooMany = ["name,phone,email", ...Array.from({ length: 5001 }, (_, i) => `P,${i},e`)].join("\n");
  assert.equal((await call("/import/patients", { method: "POST", token: t, body: { csv: tooMany } })).status, 400);
});

// ================================ backups ================================

function fakeDb(data) {
  return {
    listCollections: () => ({ toArray: async () => Object.keys(data).map((name) => ({ name })) }),
    collection: (name) => ({
      countDocuments: async () => (data[name] || []).length,
      find: () => data[name] || [],
      insertMany: async (docs) => (data[name] = data[name] || []).push(...docs),
      drop: async () => delete data[name],
    }),
  };
}
const KEY = "a-long-backup-passphrase";

test("backup and restore: everything comes back with its ids, dates and types", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-backup-"));
  const source = {
    patients: Array.from({ length: 1200 }, (_, i) => ({ _id: new ObjectId(), name: `P${i}`, dob: new Date(Date.UTC(1990, 0, 1 + (i % 28))), allergies: ["x"], n: i })),
    invoices: [{ _id: new ObjectId(), total: 59000, lines: [{ amount: 50000 }], issuedAt: new Date() }],
    "system.views": [{ _id: 1 }],
  };
  const { file, collections, bytes } = await createBackup({ db: fakeDb(source), dir, passphrase: KEY });
  assert.deepEqual(collections, { invoices: 1, patients: 1200 }, "system collections are skipped");
  assert.ok(bytes > 100);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, "only the owner can read the file");
  assert.ok(!fs.readFileSync(file).includes(Buffer.from("P1199")), "the content is not readable without the key");
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".partial")), []);

  const target = {};
  const { restored } = await restoreBackup({ db: fakeDb(target), file, passphrase: KEY });
  assert.deepEqual(restored, { invoices: 1, patients: 1200 });
  const p = target.patients[17];
  assert.ok(p._id instanceof ObjectId && p._id.equals(source.patients[17]._id));
  assert.ok(p.dob instanceof Date && p.dob.getTime() === source.patients[17].dob.getTime());
  assert.equal(Number(p.n), 17, "numbers keep their exact BSON type (Int32 here)");
  assert.equal(Number(target.invoices[0].total), 59000);
});

test("restore refuses a wrong key, a damaged file, a non-empty database (unless asked) and a non-backup file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-backup-"));
  const { file } = await createBackup({ db: fakeDb({ patients: [{ _id: new ObjectId(), name: "A" }] }), dir, passphrase: KEY });

  await assert.rejects(readBackup(file, "a-different-passphrase"), /wrong BACKUP_KEY/);
  for (const offset of [40, Math.floor(fs.statSync(file).size / 2), fs.statSync(file).size - 3]) {
    const damaged = Buffer.from(fs.readFileSync(file));
    damaged[offset] ^= 0x01;
    const p = path.join(dir, `damaged-${offset}.hfbk`);
    fs.writeFileSync(p, damaged);
    await assert.rejects(readBackup(p, KEY), /wrong BACKUP_KEY|damaged/, `byte ${offset} flipped`);
  }
  const cut = path.join(dir, "cut.hfbk");
  fs.writeFileSync(cut, fs.readFileSync(file).subarray(0, 50));
  await assert.rejects(readBackup(cut, KEY));
  const other = path.join(dir, "other.hfbk");
  fs.writeFileSync(other, Buffer.alloc(100, 1));
  await assert.rejects(readBackup(other, KEY), /not a backup file/);
  await assert.rejects(createBackup({ db: fakeDb({}), dir, passphrase: "short" }), /at least 16/);

  const busy = { patients: [{ _id: new ObjectId(), name: "Someone new" }] };
  await assert.rejects(restoreBackup({ db: fakeDb(busy), file, passphrase: KEY }), /already has data/);
  assert.equal(busy.patients[0].name, "Someone new", "nothing changed");
  await restoreBackup({ db: fakeDb(busy), file, passphrase: KEY, drop: true });
  assert.deepEqual(busy.patients.map((p) => p.name), ["A"]);

  // A wrong key never writes anything, even to an empty database
  const empty = {};
  await assert.rejects(restoreBackup({ db: fakeDb(empty), file, passphrase: "a-different-passphrase" }));
  assert.deepEqual(empty, {});
});

test("old backups are pruned, keeping the newest", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-backup-"));
  const names = ["backup-20261101-023000.hfbk", "backup-20261102-023000.hfbk", "backup-20261103-023000.hfbk", "notes.txt"];
  for (const n of names) fs.writeFileSync(path.join(dir, n), "x");
  assert.deepEqual(await pruneBackups(dir, 2), ["backup-20261101-023000.hfbk"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["backup-20261102-023000.hfbk", "backup-20261103-023000.hfbk", "notes.txt"]);
});

// ================================ API docs ================================

test("API docs list every route the server has, and nothing it does not", () => {
  const real = routeList(app).filter((r) => !r.includes("/api/docs"));
  const documented = new Set(OPS.map((o) => `${o.method.toUpperCase()} ${o.path}`));
  assert.ok(real.length >= 90);
  assert.deepEqual(real.filter((r) => !documented.has(r)), [], "undocumented routes");
  assert.deepEqual([...documented].filter((d) => !real.includes(d)), [], "documented routes that do not exist");
});

test("the OpenAPI document is valid and served with the docs page", async () => {
  const SwaggerParser = require("@apidevtools/swagger-parser");
  await SwaggerParser.validate(structuredClone(buildSpec()));
  const json = await realFetch(`${base}/api/docs/openapi.json`);
  assert.equal(json.status, 200);
  assert.equal((await json.json()).openapi, "3.0.3");
  const page = await realFetch(`${base}/api/docs/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /swagger-ui/);
  // the rest of the API keeps the strict default policy (no inline scripts)
  const other = await realFetch(`${base}/api/health`);
  assert.match(other.headers.get("content-security-policy"), /script-src 'self';/);
});
