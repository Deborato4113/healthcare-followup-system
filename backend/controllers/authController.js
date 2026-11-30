const bcrypt = require("bcryptjs");
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const { demoEnabled, ensureDemoClinic } = require("../utils/demo");
const { HttpError, isString, handleError } = require("../utils/http");
const { REGIONS, regionFor } = require("../utils/regions");
const { isValidZone, localeForCountry } = require("../utils/time");
const { audit } = require("../utils/audit");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

// Sign-in tokens carry the account's tokenVersion (see middleware/auth.js and securityController.js)
const generateToken = (doctor) => require("./securityController").signToken(doctor);

// The clinic details the frontend needs on every screen (timezone for display, branding for printouts...)
// Billing settings that are safe to show: never the Razorpay secrets, only whether they are set
function billingSummary(clinic) {
  const b = clinic.billing || {};
  const op = b.onlinePayments || {};
  return {
    taxName: b.taxName || "Tax",
    taxId: b.taxId || "",
    gstSplit: String(clinic.country).toUpperCase() === "IN" && Boolean(b.gstSplit),
    invoicePrefix: b.invoicePrefix || "INV",
    dueDays: b.dueDays ?? 0,
    paymentInstructions: b.paymentInstructions || "",
    terms: b.terms || "",
    defaultService: b.defaultService ? String(b.defaultService) : "",
    onlinePayments: {
      enabled: Boolean(op.enabled),
      keyId: op.keyId || "",
      keySet: Boolean(op.keySet),
      webhookSet: Boolean(op.webhookSet),
    },
  };
}

function clinicSummary(clinic) {
  return {
    _id: clinic._id,
    name: clinic.name,
    phone: clinic.phone,
    email: clinic.email,
    address: clinic.address,
    country: clinic.country,
    locale: localeForCountry(clinic.country),
    timezone: clinic.timezone,
    currency: clinic.currency,
    defaultCountryCode: clinic.defaultCountryCode,
    slug: clinic.slug || "",
    isDemo: Boolean(clinic.isDemo),
    publicBooking: {
      enabled: Boolean(clinic.publicBooking?.enabled),
      maxDaysAhead: clinic.publicBooking?.maxDaysAhead ?? 30,
      minNoticeHours: clinic.publicBooking?.minNoticeHours ?? 2,
      notice: clinic.publicBooking?.notice || "",
    },
    billing: billingSummary(clinic),
    settings: {
      defaultLanguage: clinic.settings.defaultLanguage || "en",
      feedbackEnabled: clinic.settings.feedbackEnabled !== false,
      feedbackHoursAfter: clinic.settings.feedbackHoursAfter ?? 2,
      slotMinutes: clinic.settings.slotMinutes,
      reminderHoursBefore: clinic.settings.reminderHoursBefore,
      followUpDaysAfter: clinic.settings.followUpDaysAfter,
      noShowGraceHours: clinic.settings.noShowGraceHours,
      workingHours: (clinic.settings.workingHours || []).map((h) => ({ day: h.day, start: h.start, end: h.end })),
    },
  };
}

function userPayload(doctor, clinic) {
  return {
    _id: doctor._id,
    name: doctor.name,
    email: doctor.email,
    role: doctor.role,
    twoFactorEnabled: Boolean(doctor.twoFactor?.enabled),
    clinic: clinicSummary(clinic),
  };
}

// Anyone may create a clinic while none exists (first-run setup). After that, new clinics can only
// sign up if the operator sets ALLOW_CLINIC_SIGNUP=true.
async function signupOpen() {
  if (process.env.ALLOW_CLINIC_SIGNUP === "true") return true;
  return (await Clinic.estimatedDocumentCount()) === 0;
}

// GET /api/auth/setup-status
async function setupStatus(req, res) {
  try {
    const demo = demoEnabled();
    // A demo site always has its demo clinic, so first-run sign-up can never be grabbed by a stranger
    if (demo) await ensureDemoClinic({ resetIfStale: false });
    const open = await signupOpen();
    res.json({ needsSetup: (await Clinic.estimatedDocumentCount()) === 0, signupOpen: open, demo });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/auth/regions  (defaults offered on the clinic setup form)
function regions(req, res) {
  res.json(REGIONS);
}

// POST /api/auth/register  -> creates a NEW clinic together with its first admin account
async function register(req, res) {
  let clinic;
  try {
    const { clinicName, name, email, password, specialization, country } = req.body || {};
    let { timezone, currency } = req.body || {};

    if (!isString(clinicName) || !clinicName.trim()) throw new HttpError(400, "Clinic name is required");
    if (!isString(name) || !name.trim()) throw new HttpError(400, "Your name is required");
    if (!isString(email) || !EMAIL_RE.test(email.trim())) throw new HttpError(400, "A valid email is required");
    if (!isString(password) || password.length < MIN_PASSWORD_LENGTH) {
      throw new HttpError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    if (specialization !== undefined && !isString(specialization)) throw new HttpError(400, "Invalid specialization");

    if (!(await signupOpen())) {
      throw new HttpError(403, "Clinic sign-up is closed. Ask the platform operator to create your clinic.");
    }

    const region = regionFor(country) || regionFor("IN");
    if (timezone !== undefined && !isValidZone(timezone)) throw new HttpError(400, "Invalid timezone");
    if (currency !== undefined && !/^[A-Za-z]{3}$/.test(currency)) throw new HttpError(400, "Invalid currency");

    if (await Doctor.findOne({ email: email.trim().toLowerCase() })) {
      throw new HttpError(409, "Email already registered");
    }

    clinic = await Clinic.create({
      name: clinicName,
      country: region.code,
      timezone: timezone || region.timezone,
      currency: currency || region.currency,
      defaultCountryCode: region.callingCode,
    });

    const doctor = await Doctor.create({
      clinic: clinic._id,
      name,
      email,
      password: await bcrypt.hash(password, 10),
      specialization,
      role: "admin",
    });

    res.status(201).json({ ...userPayload(doctor, clinic), token: generateToken(doctor) });
  } catch (err) {
    // Don't leave an empty clinic behind if the admin account could not be created
    if (clinic && !(err instanceof HttpError)) await Clinic.deleteOne({ _id: clinic._id }).catch(() => {});
    handleError(res, err);
  }
}

// POST /api/auth/login
async function login(req, res) {
  try {
    const { email, password } = req.body || {};

    // Reject non-strings so objects like { "$gt": "" } can never reach the query
    if (!isString(email) || !isString(password)) {
      throw new HttpError(400, "Email and password are required");
    }

    const doctor = await Doctor.findOne({ email: email.trim().toLowerCase() });
    if (!doctor || !doctor.active) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    const match = await bcrypt.compare(password, doctor.password);
    if (!match) return res.status(401).json({ message: "Invalid credentials" });

    if (!doctor.clinic) {
      return res.status(403).json({ message: "This account is not linked to a clinic. Run the migration script." });
    }
    const clinic = await Clinic.findById(doctor.clinic);
    if (!clinic || !clinic.active) {
      return res.status(403).json({ message: "This clinic is inactive" });
    }

    // Two-step sign-in: the password was right, now the code from the authenticator app
    if (doctor.twoFactor?.enabled) {
      const { signChallenge } = require("./securityController");
      return res.json({ twoFactorRequired: true, challenge: signChallenge(doctor) });
    }

    audit({ user: doctor, ip: req.ip }, "login", "auth", doctor._id, "Signed in");
    res.json({ ...userPayload(doctor, clinic), token: generateToken(doctor) });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/auth/me  (re-reads the account and clinic, e.g. after settings change)
async function me(req, res) {
  res.json(userPayload(req.user, req.clinic));
}

module.exports = {
  register,
  login,
  me,
  setupStatus,
  regions,
  clinicSummary,
  userPayload,
  MIN_PASSWORD_LENGTH,
  EMAIL_RE,
};
