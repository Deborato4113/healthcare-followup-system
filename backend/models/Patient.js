const crypto = require("crypto");
const mongoose = require("mongoose");
const { normalizePhone, E164_RE } = require("../utils/text");

const patientSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: {
      type: String,
      required: true,
      trim: true,
      set: normalizePhone, // stored as E.164, e.g. +91XXXXXXXXXX (controllers pass the clinic's country code first)
      validate: {
        validator: (v) => E164_RE.test(v),
        message: "Phone must be a valid number, e.g. +919876543210",
      },
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Email is not valid"],
    },
    dob: { type: Date },
    gender: { type: String, enum: ["male", "female", "other", "unspecified"], default: "unspecified" },
    bloodGroup: { type: String, enum: ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], default: "" },
    allergies: { type: [String], default: [] },
    currentMedications: { type: [String], default: [] },
    notes: { type: String, trim: true, maxlength: 2000 }, // brief history
    preferredChannel: { type: String, enum: ["whatsapp", "sms", "email"], default: "email" },

    // Language of the messages we send this patient
    language: { type: String, enum: ["en", "hi"], default: "en" },
    // Consent: patients who opt out (STOP reply, unsubscribe link, or staff) receive no automated messages
    messagingOptOut: { type: Boolean, default: false },
    optedOutAt: { type: Date },
    optedOutVia: { type: String, enum: ["whatsapp", "link", "staff", "public", "email"] },
    consentGivenAt: { type: Date },
    // Random token used in the unsubscribe link of emails
    unsubscribeToken: { type: String, default: () => crypto.randomBytes(16).toString("hex") },
  },
  { timestamps: true } // adds createdAt / updatedAt
);

// A phone number is unique within a clinic (two clinics may have the same patient)
patientSchema.index({ clinic: 1, phone: 1 }, { unique: true });
patientSchema.index({ phone: 1 });
patientSchema.index({ unsubscribeToken: 1 });

module.exports = mongoose.model("Patient", patientSchema);
