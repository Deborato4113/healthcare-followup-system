const mongoose = require("mongoose");
const { isValidZone } = require("../utils/time");

// Mon-Sat, 09:00-17:00
function defaultWorkingHours() {
  return [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "09:00", end: "17:00" }));
}

const hoursSchema = new mongoose.Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true }, // ISO weekday: Monday=1 ... Sunday=7
    start: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
    end: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
  },
  { _id: false }
);

const clinicSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 30 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    address: { type: String, trim: true, maxlength: 300 },

    country: { type: String, default: "IN", uppercase: true, match: /^[A-Z]{2}$/ },
    timezone: {
      type: String,
      default: "Asia/Kolkata",
      validate: { validator: isValidZone, message: "Timezone is not a valid IANA timezone" },
    },
    currency: { type: String, default: "INR", uppercase: true, match: /^[A-Z]{3}$/ },
    defaultCountryCode: { type: String, default: "+91", match: /^\+\d{1,4}$/ },

    // Public booking page lives at /book/<slug>
    slug: { type: String, trim: true, lowercase: true, match: /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, unique: true, sparse: true },
    publicBooking: {
      enabled: { type: Boolean, default: false },
      maxDaysAhead: { type: Number, default: 30, min: 1, max: 180 },
      minNoticeHours: { type: Number, default: 2, min: 0, max: 72 },
      notice: { type: String, trim: true, maxlength: 300 }, // shown at the top of the page
    },

    settings: {
      defaultLanguage: { type: String, enum: ["en", "hi"], default: "en" },
      feedbackEnabled: { type: Boolean, default: true },
      feedbackHoursAfter: { type: Number, default: 2, min: 1, max: 72 },
      reminderHoursBefore: { type: Number, default: 24, min: 1, max: 168 },
      followUpDaysAfter: { type: Number, default: 3, min: 0, max: 60 },
      slotMinutes: { type: Number, default: 15, min: 5, max: 120 },
      noShowGraceHours: { type: Number, default: 3, min: 1, max: 48 },
      workingHours: { type: [hoursSchema], default: defaultWorkingHours },
    },

    // Billing (Phase 3)
    billing: {
      taxName: { type: String, trim: true, maxlength: 20, default: "Tax" }, // "GST", "VAT"...
      taxId: { type: String, trim: true, maxlength: 40 }, // GSTIN / VAT number printed on invoices
      gstSplit: { type: Boolean, default: false }, // India: show CGST + SGST (or IGST) instead of one tax line
      invoicePrefix: { type: String, trim: true, uppercase: true, match: /^[A-Z0-9]{1,4}$/, default: "INV" },
      dueDays: { type: Number, default: 0, min: 0, max: 365 }, // payment due this many days after the invoice date
      paymentInstructions: { type: String, trim: true, maxlength: 500 }, // UPI id / bank details printed on invoices
      terms: { type: String, trim: true, maxlength: 500 },
      defaultService: { type: mongoose.Schema.Types.ObjectId, ref: "Service" }, // pre-filled on new invoices (e.g. Consultation)
      onlinePayments: {
        enabled: { type: Boolean, default: false },
        keyId: { type: String, trim: true, maxlength: 60 }, // Razorpay key id (public)
        // Encrypted at rest (utils/crypto.js) and never returned by any endpoint
        keySecret: { type: String, select: false },
        webhookSecret: { type: String, select: false },
        // Whether those secrets exist (safe to show in Settings)
        keySet: { type: Boolean, default: false },
        webhookSet: { type: Boolean, default: false },
      },
    },

    active: { type: Boolean, default: true },

    // The public demo clinic (see utils/demo.js): sample data, never sends a real message, resets itself
    isDemo: { type: Boolean, default: false },
    demoSeededAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Clinic", clinicSchema);
module.exports.defaultWorkingHours = defaultWorkingHours;
