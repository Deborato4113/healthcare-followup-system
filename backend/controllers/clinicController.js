const { HttpError, isString, handleError } = require("../utils/http");
const { isValidZone } = require("../utils/time");
const { validateWeeklyHours } = require("../utils/schedule");
const { audit } = require("../utils/audit");
const { clinicSummary } = require("./authController");
const Service = require("../models/Service");
const { isObjectId } = require("../utils/http");
const { encrypt } = require("../utils/crypto");

const TEXT_FIELDS = { name: 120, phone: 30, email: 120, address: 300 };
const NUMBER_SETTINGS = ["reminderHoursBefore", "followUpDaysAfter", "slotMinutes", "noShowGraceHours", "feedbackHoursAfter"];
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const RAZORPAY_KEY_ID_RE = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Validates and applies the billing section of the settings form
async function applyBilling(clinic, b) {
  if (!b || typeof b !== "object") throw new HttpError(400, "Invalid billing settings");
  const target = clinic.billing;

  const text = (key, max, label) => {
    if (b[key] === undefined) return;
    if (!isString(b[key]) || b[key].length > max) throw new HttpError(400, `${label} is too long (${max} characters max)`);
    target[key] = b[key].trim();
  };
  text("taxName", 20, "The tax name");
  text("paymentInstructions", 500, "The payment instructions");
  text("terms", 500, "The terms");

  if (b.taxId !== undefined) {
    if (!isString(b.taxId) || b.taxId.length > 40) throw new HttpError(400, "The tax number is too long");
    const id = b.taxId.trim().toUpperCase();
    if (id && String(clinic.country).toUpperCase() === "IN" && !GSTIN_RE.test(id)) {
      throw new HttpError(400, "That does not look like a valid GSTIN (15 characters, e.g. 22AAAAA0000A1Z5)");
    }
    target.taxId = id;
  }
  if (b.gstSplit !== undefined) {
    if (typeof b.gstSplit !== "boolean") throw new HttpError(400, "Invalid GST setting");
    target.gstSplit = b.gstSplit;
  }
  if (b.invoicePrefix !== undefined) {
    const p = isString(b.invoicePrefix) ? b.invoicePrefix.trim().toUpperCase() : "";
    if (!/^[A-Z0-9]{1,4}$/.test(p)) throw new HttpError(400, "The invoice prefix must be 1 to 4 letters or numbers");
    target.invoicePrefix = p;
  }
  if (b.dueDays !== undefined) {
    if (!Number.isInteger(b.dueDays) || b.dueDays < 0 || b.dueDays > 365) throw new HttpError(400, "Payment due days must be a whole number from 0 to 365");
    target.dueDays = b.dueDays;
  }
  if (b.defaultService !== undefined) {
    if (b.defaultService === "" || b.defaultService === null) {
      target.defaultService = undefined;
    } else {
      if (!isObjectId(b.defaultService)) throw new HttpError(400, "Invalid default service");
      if (!(await Service.findOne({ _id: b.defaultService, clinic: clinic._id }))) throw new HttpError(404, "That service was not found");
      target.defaultService = b.defaultService;
    }
  }

  const op = b.onlinePayments;
  // The demo never stores payment keys (they would be real secrets typed into a public site)
  if (op !== undefined && clinic.isDemo) throw new HttpError(403, "Online payment keys cannot be saved in the demo.");
  if (op !== undefined) {
    if (!op || typeof op !== "object") throw new HttpError(400, "Invalid online payment settings");
    const t = target.onlinePayments;
    if (op.keyId !== undefined) {
      const id = isString(op.keyId) ? op.keyId.trim() : "";
      if (id && !RAZORPAY_KEY_ID_RE.test(id)) throw new HttpError(400, "That is not a valid Razorpay Key ID (it starts with rzp_test_ or rzp_live_)");
      t.keyId = id;
    }
    // Secrets are write-only: sending an empty value leaves the stored one alone
    for (const [field, flag, label] of [["keySecret", "keySet", "Key Secret"], ["webhookSecret", "webhookSet", "Webhook secret"]]) {
      if (op[field] === undefined || op[field] === "") continue;
      if (!isString(op[field]) || op[field].length < 6 || op[field].length > 100) throw new HttpError(400, `The ${label} is not valid`);
      t[field] = encrypt(op[field].trim());
      t[flag] = true;
    }
    if (op.clear === true) {
      t.keyId = "";
      t.keySecret = undefined;
      t.webhookSecret = undefined;
      t.keySet = false;
      t.webhookSet = false;
      t.enabled = false;
    }
    if (op.enabled !== undefined) {
      if (typeof op.enabled !== "boolean") throw new HttpError(400, "Invalid online payment setting");
      t.enabled = op.enabled;
    }
    if (t.enabled && !(t.keyId && t.keySet)) {
      throw new HttpError(400, "Enter your Razorpay Key ID and Key Secret before turning on online payments");
    }
  }
}

// GET /api/clinic
function getClinic(req, res) {
  res.json(clinicSummary(req.clinic));
}

// PUT /api/clinic  (admin only)
async function updateClinic(req, res) {
  try {
    const body = req.body || {};
    const clinic = req.clinic;

    for (const [field, max] of Object.entries(TEXT_FIELDS)) {
      if (body[field] === undefined) continue;
      if (!isString(body[field]) || body[field].length > max) throw new HttpError(400, `Invalid ${field}`);
      clinic[field] = body[field];
    }
    if (!clinic.name || !clinic.name.trim()) throw new HttpError(400, "Clinic name is required");

    if (body.country !== undefined) {
      if (!isString(body.country) || !/^[A-Za-z]{2}$/.test(body.country)) throw new HttpError(400, "Invalid country");
      clinic.country = body.country;
    }
    if (body.timezone !== undefined) {
      if (!isValidZone(body.timezone)) throw new HttpError(400, "Invalid timezone");
      clinic.timezone = body.timezone;
    }
    if (body.currency !== undefined) {
      if (!isString(body.currency) || !/^[A-Za-z]{3}$/.test(body.currency)) throw new HttpError(400, "Invalid currency");
      clinic.currency = body.currency;
    }
    if (body.defaultCountryCode !== undefined) {
      if (!isString(body.defaultCountryCode) || !/^\+\d{1,4}$/.test(body.defaultCountryCode)) {
        throw new HttpError(400, "Country calling code must look like +91");
      }
      clinic.defaultCountryCode = body.defaultCountryCode;
    }

    if (body.slug !== undefined) {
      const slug = isString(body.slug) ? body.slug.trim().toLowerCase() : null;
      if (slug === "") {
        clinic.slug = undefined;
      } else if (!slug || !SLUG_RE.test(slug)) {
        throw new HttpError(400, "The booking page address must be 3-40 letters, numbers or hyphens");
      } else {
        clinic.slug = slug;
      }
    }

    const pb = body.publicBooking;
    if (pb !== undefined) {
      if (!pb || typeof pb !== "object") throw new HttpError(400, "Invalid public booking settings");
      if (pb.enabled !== undefined) {
        if (typeof pb.enabled !== "boolean") throw new HttpError(400, "Invalid public booking setting");
        clinic.publicBooking.enabled = pb.enabled;
      }
      for (const key of ["maxDaysAhead", "minNoticeHours"]) {
        if (pb[key] === undefined) continue;
        if (!Number.isInteger(pb[key])) throw new HttpError(400, `${key} must be a whole number`);
        clinic.publicBooking[key] = pb[key];
      }
      if (pb.notice !== undefined) {
        if (!isString(pb.notice) || pb.notice.length > 300) throw new HttpError(400, "The notice is too long (300 characters max)");
        clinic.publicBooking.notice = pb.notice;
      }
    }
    if (clinic.publicBooking?.enabled && !clinic.slug) {
      throw new HttpError(400, "Choose a booking page address before turning on online booking");
    }

    const s = body.settings;
    if (s !== undefined) {
      if (!s || typeof s !== "object") throw new HttpError(400, "Invalid settings");
      for (const key of NUMBER_SETTINGS) {
        if (s[key] === undefined) continue;
        if (!Number.isInteger(s[key])) throw new HttpError(400, `${key} must be a whole number`);
        clinic.settings[key] = s[key];
      }
      if (s.defaultLanguage !== undefined) {
        if (!["en", "hi"].includes(s.defaultLanguage)) throw new HttpError(400, "Unsupported language");
        clinic.settings.defaultLanguage = s.defaultLanguage;
      }
      if (s.feedbackEnabled !== undefined) {
        if (typeof s.feedbackEnabled !== "boolean") throw new HttpError(400, "Invalid feedback setting");
        clinic.settings.feedbackEnabled = s.feedbackEnabled;
      }
      if (s.workingHours !== undefined) {
        const { value, error } = validateWeeklyHours(s.workingHours);
        if (error) throw new HttpError(400, error);
        clinic.settings.workingHours = value;
      }
    }

    if (body.billing !== undefined) await applyBilling(clinic, body.billing);

    await clinic.save(); // runs the schema validators (ranges etc.)

    audit(req, "update", "clinic", clinic._id, "Updated clinic settings");
    res.json(clinicSummary(clinic));
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: "That booking page address is already taken" });
    handleError(res, err);
  }
}

module.exports = { getClinic, updateClinic };
