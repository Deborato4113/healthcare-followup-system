const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const QRCode = require("qrcode");
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const { HttpError, isString, handleError } = require("../utils/http");
const { audit } = require("../utils/audit");
const { encrypt, decrypt } = require("../utils/crypto");
const { sendEmail } = require("../utils/email");
const { escapeHtml } = require("../utils/text");
const { frontendUrl } = require("../utils/notify");
const { notifyStaff } = require("../utils/inbox");
const {
  generateSecret,
  verifyTotp,
  otpauthUrl,
  generateRecoveryCodes,
  hashRecoveryCode,
  normaliseRecoveryCode,
} = require("../utils/totp");

const MIN_PASSWORD_LENGTH = 8;
const RESET_TTL_MS = 60 * 60 * 1000; // a reset link works for one hour
const RESET_RESEND_MS = 2 * 60 * 1000; // at most one reset email per account every two minutes
const CHALLENGE_TTL = "5m"; // time to type the 2FA code after the password
const MAX_2FA_FAILURES = 5; // then the account's 2FA step is locked for a while
const LOCK_MS = 15 * 60 * 1000;
const PENDING_SETUP_TTL_MS = 30 * 60 * 1000;

const sha256 = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");

// The sign-in token. `v` ties it to the account's tokenVersion (see middleware/auth.js).
function signToken(doctor) {
  return jwt.sign({ id: String(doctor._id), v: doctor.tokenVersion || 0 }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
}

// "Password correct, now the code" - a short-lived token that cannot be used for anything else
function signChallenge(doctor) {
  return jwt.sign({ id: String(doctor._id), v: doctor.tokenVersion || 0, purpose: "2fa" }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: CHALLENGE_TTL,
  });
}

function checkNewPassword(password) {
  if (!isString(password) || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (password.length > 200) throw new HttpError(400, "Password is too long");
}

// Emails about the account itself (not patient messages). Never throws: a mail problem must not
// reveal whether an account exists, and must not undo a password change that already happened.
async function sendAccountEmail(to, subject, paragraphs) {
  try {
    const html = paragraphs.map((p) => `<p style="font-family:sans-serif;font-size:14px;color:#222">${p}</p>`).join("");
    await sendEmail({ to, subject, html });
    return true;
  } catch (err) {
    console.error(`[security] Could not send "${subject}" email:`, err.message);
    return false;
  }
}

// ================================ Password reset ================================

// POST /api/auth/forgot-password { email }
// Always answers the same way, quickly, whether or not the address has an account.
async function forgotPassword(req, res) {
  const { email } = req.body || {};
  if (!isString(email) || !email.trim() || email.length > 200) {
    return res.status(400).json({ message: "Please enter your email address" });
  }
  res.json({ message: "If an account exists for that address, a link to reset the password is on its way." });

  // The work happens after the answer, so the response time does not reveal whether the account exists
  try {
    const now = Date.now();
    const token = crypto.randomBytes(32).toString("hex");
    const doctor = await Doctor.findOneAndUpdate(
      {
        email: email.trim().toLowerCase(),
        active: true,
        $or: [{ resetRequestedAt: null }, { resetRequestedAt: { $lte: new Date(now - RESET_RESEND_MS) } }],
      },
      { $set: { resetTokenHash: sha256(token), resetTokenExpires: new Date(now + RESET_TTL_MS), resetRequestedAt: new Date(now) } },
      { new: true }
    );
    if (!doctor) return;

    const link = `${frontendUrl()}/reset-password/${token}`;
    await sendAccountEmail(doctor.email, "Reset your password", [
      `Hello ${escapeHtml(doctor.name)},`,
      "Someone (hopefully you) asked to reset the password of your clinic dashboard account.",
      `<a href="${escapeHtml(link)}" style="color:#2f6f62">Choose a new password</a> (the link works for one hour, once).`,
      "If you did not ask for this, ignore this email: your password stays the same.",
    ]);
    audit({ user: doctor, ip: req.ip }, "password_reset_requested", "auth", doctor._id, "Requested a password reset link");
  } catch (err) {
    console.error("[security] forgot-password failed:", err.message);
  }
}

// POST /api/auth/reset-password { token, password }
async function resetPassword(req, res) {
  try {
    const { token, password } = req.body || {};
    if (!isString(token) || !/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, "This reset link is not valid. Please ask for a new one.");
    checkNewPassword(password);

    const hash = await bcrypt.hash(password, 10);
    // One atomic step: the link is used up at the same moment the password changes, so it can never work twice
    const doctor = await Doctor.findOneAndUpdate(
      { resetTokenHash: sha256(token), resetTokenExpires: { $gt: new Date() }, active: true },
      {
        $set: { password: hash, passwordChangedAt: new Date() },
        $unset: { resetTokenHash: 1, resetTokenExpires: 1, resetRequestedAt: 1 },
        $inc: { tokenVersion: 1 }, // signs out every existing session
      },
      { new: true }
    );
    if (!doctor) throw new HttpError(400, "This reset link is not valid or has expired. Please ask for a new one.");

    audit({ user: doctor, ip: req.ip }, "password_reset", "auth", doctor._id, "Reset password with an emailed link");
    await sendAccountEmail(doctor.email, "Your password was changed", [
      `Hello ${escapeHtml(doctor.name)},`,
      "The password of your clinic dashboard account was just changed, and every device was signed out.",
      "If this was not you, contact your clinic administrator straight away.",
    ]);
    // Two-step sign-in (if on) is still required afterwards: a reset link never skips it
    res.json({ message: "Your password has been changed. Please sign in." });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/auth/change-password { currentPassword, newPassword }  (signed in)
async function changePassword(req, res) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!isString(currentPassword)) throw new HttpError(400, "Please enter your current password");
    checkNewPassword(newPassword);
    if (currentPassword === newPassword) throw new HttpError(400, "The new password must be different");

    const doctor = await Doctor.findById(req.user._id).select("+password");
    if (!doctor || !(await bcrypt.compare(currentPassword, doctor.password))) {
      throw new HttpError(400, "Your current password is not correct");
    }
    const updated = await Doctor.findOneAndUpdate(
      { _id: doctor._id },
      { $set: { password: await bcrypt.hash(newPassword, 10), passwordChangedAt: new Date() }, $inc: { tokenVersion: 1 } },
      { new: true }
    );
    audit(req, "password_change", "auth", doctor._id, "Changed own password");
    // Other devices are signed out; this one gets a fresh token so the person stays signed in here
    res.json({ message: "Password changed. Other devices have been signed out.", token: signToken(updated) });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/auth/sign-out-everywhere  (signed in)
async function signOutEverywhere(req, res) {
  try {
    await Doctor.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
    audit(req, "sign_out_all", "auth", req.user._id, "Signed out of all devices");
    res.json({ message: "Signed out everywhere." });
  } catch (err) {
    handleError(res, err);
  }
}

// ================================ Two-step sign-in ================================

// Checks a 6-digit code (or a recovery code) for an account and records the result.
// Returns { ok, usedRecoveryCode }. Codes work once; repeated failures lock the 2FA step for 15 minutes.
async function checkSecondFactor(doctorId, code) {
  const doctor = await Doctor.findById(doctorId).select(
    "+twoFactor.secret +twoFactor.recoveryCodes +twoFactor.lastStep +twoFactor.failedAttempts +twoFactor.lockedUntil"
  );
  if (!doctor || !doctor.twoFactor?.enabled) return { ok: false, doctor };
  const tf = doctor.twoFactor;
  if (tf.lockedUntil && tf.lockedUntil > new Date()) {
    throw new HttpError(429, "Too many wrong codes. Please wait 15 minutes and try again.");
  }

  const text = String(code || "").trim();
  let ok = false;
  let usedRecoveryCode = false;

  if (/^\d{3}\s?\d{3}$/.test(text)) {
    const step = verifyTotp(decrypt(tf.secret), text.replace(/\s/g, ""));
    if (step !== null) {
      // Accept only a step newer than the last one used: the same code cannot be used twice
      const res = await Doctor.updateOne(
        { _id: doctor._id, $or: [{ "twoFactor.lastStep": null }, { "twoFactor.lastStep": { $lt: step } }] },
        { $set: { "twoFactor.lastStep": step, "twoFactor.failedAttempts": 0 }, $unset: { "twoFactor.lockedUntil": 1 } }
      );
      ok = res.modifiedCount === 1 || res.matchedCount === 1;
    }
  } else if (normaliseRecoveryCode(text).length === 12) {
    // $pull in the same update that checks for it: a recovery code can only ever be used once
    const hash = hashRecoveryCode(text);
    const res = await Doctor.updateOne(
      { _id: doctor._id, "twoFactor.recoveryCodes": hash },
      { $pull: { "twoFactor.recoveryCodes": hash }, $set: { "twoFactor.failedAttempts": 0 }, $unset: { "twoFactor.lockedUntil": 1 } }
    );
    ok = res.modifiedCount === 1 || res.matchedCount === 1;
    usedRecoveryCode = ok;
  }

  if (!ok) {
    const failures = (tf.failedAttempts || 0) + 1;
    const set = { "twoFactor.failedAttempts": failures >= MAX_2FA_FAILURES ? 0 : failures };
    if (failures >= MAX_2FA_FAILURES) set["twoFactor.lockedUntil"] = new Date(Date.now() + LOCK_MS);
    await Doctor.updateOne({ _id: doctor._id }, { $set: set });
  }
  return { ok, usedRecoveryCode, doctor, recoveryCodesLeft: usedRecoveryCode ? (tf.recoveryCodes || []).length - 1 : undefined };
}

// POST /api/auth/2fa/verify { challenge, code }  - second step of signing in
async function verifyLogin(req, res) {
  try {
    const { challenge, code } = req.body || {};
    if (!isString(challenge) || !isString(code)) throw new HttpError(400, "Please enter the code from your authenticator app");

    let decoded;
    try {
      decoded = jwt.verify(challenge, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
      throw new HttpError(401, "This sign-in has expired. Please enter your password again.");
    }
    if (decoded.purpose !== "2fa") throw new HttpError(401, "This sign-in has expired. Please enter your password again.");

    const { ok, usedRecoveryCode, doctor, recoveryCodesLeft } = await checkSecondFactor(decoded.id, code);
    if (!doctor || !doctor.active || (decoded.v || 0) !== (doctor.tokenVersion || 0)) {
      throw new HttpError(401, "This sign-in has expired. Please enter your password again.");
    }
    if (!ok) throw new HttpError(401, "That code is not correct. Codes change every 30 seconds.");

    const clinic = await Clinic.findById(doctor.clinic);
    if (!clinic || !clinic.active) throw new HttpError(403, "This clinic is inactive");

    audit({ user: doctor, ip: req.ip }, "login", "auth", doctor._id, usedRecoveryCode ? "Signed in with a recovery code" : "Signed in (two-step)");
    const { userPayload } = require("./authController");
    res.json({
      ...userPayload(doctor, clinic),
      token: signToken(doctor),
      ...(usedRecoveryCode ? { recoveryCodesLeft } : {}),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/auth/2fa  - is it on, and how many recovery codes are left?
async function twoFactorStatus(req, res) {
  try {
    const doctor = await Doctor.findById(req.user._id).select("+twoFactor.recoveryCodes");
    res.json({
      enabled: Boolean(doctor?.twoFactor?.enabled),
      enabledAt: doctor?.twoFactor?.enabledAt || null,
      recoveryCodesLeft: doctor?.twoFactor?.enabled ? (doctor.twoFactor.recoveryCodes || []).length : 0,
    });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/auth/2fa/setup  - a new secret and QR code; nothing changes until a code is confirmed
async function setupTwoFactor(req, res) {
  try {
    if (req.user.twoFactor?.enabled) throw new HttpError(409, "Two-step sign-in is already on. Turn it off first to set up a new phone.");
    const secret = generateSecret();
    await Doctor.updateOne(
      { _id: req.user._id },
      { $set: { "twoFactor.pendingSecret": encrypt(secret), "twoFactor.pendingCreatedAt": new Date() } }
    );
    const url = otpauthUrl({ secret, account: req.user.email, issuer: req.clinic.name || "Clinic dashboard" });
    const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    res.json({ secret, otpauthUrl: url, qrSvg });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/auth/2fa/enable { code }  - confirms the app works, turns 2FA on, returns recovery codes ONCE
async function enableTwoFactor(req, res) {
  try {
    const { code } = req.body || {};
    const doctor = await Doctor.findById(req.user._id).select("+twoFactor.pendingSecret +twoFactor.pendingCreatedAt");
    const pending = doctor?.twoFactor?.pendingSecret;
    const fresh = doctor?.twoFactor?.pendingCreatedAt && Date.now() - new Date(doctor.twoFactor.pendingCreatedAt).getTime() < PENDING_SETUP_TTL_MS;
    if (doctor?.twoFactor?.enabled) throw new HttpError(409, "Two-step sign-in is already on");
    if (!pending || !fresh) throw new HttpError(400, "Please start the setup again");

    const secret = decrypt(pending);
    const step = verifyTotp(secret, code);
    if (step === null) throw new HttpError(400, "That code is not correct. Check the time on your phone and try the newest code.");

    const codes = generateRecoveryCodes();
    const result = await Doctor.updateOne(
      { _id: doctor._id, "twoFactor.enabled": { $ne: true }, "twoFactor.pendingSecret": pending },
      {
        $set: {
          "twoFactor.enabled": true,
          "twoFactor.enabledAt": new Date(),
          "twoFactor.secret": pending, // already encrypted
          "twoFactor.recoveryCodes": codes.map(hashRecoveryCode),
          "twoFactor.lastStep": step,
          "twoFactor.failedAttempts": 0,
        },
        $unset: { "twoFactor.pendingSecret": 1, "twoFactor.pendingCreatedAt": 1, "twoFactor.lockedUntil": 1 },
      }
    );
    if (result.matchedCount !== 1) throw new HttpError(409, "Please start the setup again");

    audit(req, "2fa_enabled", "auth", doctor._id, "Turned on two-step sign-in");
    res.json({ message: "Two-step sign-in is on.", recoveryCodes: codes });
  } catch (err) {
    handleError(res, err);
  }
}

async function requirePasswordAndCode(req) {
  const { password, code } = req.body || {};
  if (!isString(password) || !isString(code)) throw new HttpError(400, "Please enter your password and a current code");
  const withPassword = await Doctor.findById(req.user._id).select("+password");
  if (!withPassword || !(await bcrypt.compare(password, withPassword.password))) throw new HttpError(400, "Your password is not correct");
  const { ok } = await checkSecondFactor(req.user._id, code);
  if (!ok) throw new HttpError(400, "That code is not correct");
}

// POST /api/auth/2fa/disable { password, code }
async function disableTwoFactor(req, res) {
  try {
    if (!req.user.twoFactor?.enabled) throw new HttpError(400, "Two-step sign-in is not on");
    await requirePasswordAndCode(req);
    await Doctor.updateOne(
      { _id: req.user._id },
      {
        $set: { "twoFactor.enabled": false, "twoFactor.failedAttempts": 0 },
        $unset: { "twoFactor.secret": 1, "twoFactor.recoveryCodes": 1, "twoFactor.lastStep": 1, "twoFactor.enabledAt": 1, "twoFactor.lockedUntil": 1 },
      }
    );
    audit(req, "2fa_disabled", "auth", req.user._id, "Turned off two-step sign-in");
    res.json({ message: "Two-step sign-in is off." });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/auth/2fa/recovery-codes { password, code }  - new set; the old codes stop working
async function regenerateRecoveryCodes(req, res) {
  try {
    if (!req.user.twoFactor?.enabled) throw new HttpError(400, "Two-step sign-in is not on");
    await requirePasswordAndCode(req);
    const codes = generateRecoveryCodes();
    await Doctor.updateOne({ _id: req.user._id }, { $set: { "twoFactor.recoveryCodes": codes.map(hashRecoveryCode) } });
    audit(req, "2fa_recovery_codes", "auth", req.user._id, "Made new recovery codes");
    res.json({ recoveryCodes: codes });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/doctors/:id/reset-2fa  (admin) - for someone who lost their phone and their recovery codes
async function adminResetTwoFactor(req, res) {
  try {
    if (String(req.params.id) === String(req.user._id)) {
      throw new HttpError(400, "You cannot reset your own two-step sign-in here. Use a recovery code, or ask another admin.");
    }
    const target = await Doctor.findOneAndUpdate(
      { _id: req.params.id, clinic: req.clinicId, "twoFactor.enabled": true },
      {
        $set: { "twoFactor.enabled": false, "twoFactor.failedAttempts": 0 },
        $unset: { "twoFactor.secret": 1, "twoFactor.recoveryCodes": 1, "twoFactor.lastStep": 1, "twoFactor.enabledAt": 1, "twoFactor.lockedUntil": 1 },
        $inc: { tokenVersion: 1 },
      },
      { new: true }
    );
    if (!target) throw new HttpError(404, "No account with two-step sign-in turned on was found");
    audit(req, "2fa_reset", "doctor", target._id, `Turned off two-step sign-in for ${target.name}`);
    await notifyStaff(req.clinicId, {
      type: "system",
      title: `${req.user.name} turned off two-step sign-in for ${target.name}`,
      body: "They were signed out and can set it up again under Account.",
      roles: ["admin"],
    });
    await sendAccountEmail(target.email, "Two-step sign-in was turned off", [
      `Hello ${escapeHtml(target.name)},`,
      `An administrator (${escapeHtml(req.user.name)}) turned off two-step sign-in for your account. You have been signed out.`,
      "Sign in again and set it up under Account. If you did not ask for this, tell your clinic straight away.",
    ]);
    res.json({ message: `Two-step sign-in turned off for ${target.name}` });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/doctors/:id/sign-out  (admin) - end every session of another account (e.g. a lost laptop)
async function adminSignOut(req, res) {
  try {
    const target = await Doctor.findOneAndUpdate({ _id: req.params.id, clinic: req.clinicId }, { $inc: { tokenVersion: 1 } }, { new: true });
    if (!target) throw new HttpError(404, "Account not found");
    audit(req, "sign_out_all", "doctor", target._id, `Signed ${target.name} out of all devices`);
    res.json({ message: `${target.name} has been signed out everywhere` });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  signToken,
  signChallenge,
  forgotPassword,
  resetPassword,
  changePassword,
  signOutEverywhere,
  verifyLogin,
  twoFactorStatus,
  setupTwoFactor,
  enableTwoFactor,
  disableTwoFactor,
  regenerateRecoveryCodes,
  adminResetTwoFactor,
  adminSignOut,
  checkSecondFactor,
  MAX_2FA_FAILURES,
};
