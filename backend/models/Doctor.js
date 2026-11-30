const mongoose = require("mongoose");
const { ROLES } = require("../utils/permissions");

const hoursSchema = new mongoose.Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true }, // ISO weekday: Monday=1 ... Sunday=7
    start: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
    end: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
  },
  { _id: false }
);

const timeOffSchema = new mongoose.Schema({
  from: { type: Date, required: true },
  to: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 200 },
});

// A Doctor document is also a login account (role: admin / doctor / receptionist / accountant / staff).
const doctorSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true }, // hashed
    specialization: { type: String, trim: true, maxlength: 120 },
    role: { type: String, enum: ROLES, default: "doctor" },
    active: { type: Boolean, default: true },

    // Personal schedule. Empty weeklyHours = follow the clinic's working hours.
    weeklyHours: { type: [hoursSchema], default: [] },
    slotMinutes: { type: Number, min: 5, max: 120, default: null }, // null = clinic default
    timeOff: { type: [timeOffSchema], default: [] },

    // ---- Account security ----
    // Raised whenever the password changes (or on "sign out everywhere"): every token issued before
    // carries the old number and stops working.
    tokenVersion: { type: Number, default: 0 },
    passwordChangedAt: { type: Date },
    // Password reset: only a hash of the emailed token is kept, and only for an hour
    resetTokenHash: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
    resetRequestedAt: { type: Date, select: false },
    // Two-step sign-in with an authenticator app
    twoFactor: {
      enabled: { type: Boolean, default: false },
      enabledAt: { type: Date },
      secret: { type: String, select: false }, // encrypted (utils/crypto)
      pendingSecret: { type: String, select: false }, // during setup, until the first code is confirmed
      pendingCreatedAt: { type: Date, select: false },
      recoveryCodes: { type: [String], select: false, default: undefined }, // sha256 hashes, single use
      lastStep: { type: Number, select: false }, // last accepted 30-second step: a code works only once
      failedAttempts: { type: Number, default: 0, select: false },
      lockedUntil: { type: Date, select: false },
    },
  },
  { timestamps: true }
);

doctorSchema.index({ resetTokenHash: 1 }, { sparse: true });

module.exports = mongoose.model("Doctor", doctorSchema);
