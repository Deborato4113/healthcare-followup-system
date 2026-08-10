const mongoose = require("mongoose");

const patientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true }, // E.164 format e.g. +91XXXXXXXXXX
    email: { type: String, required: true, trim: true, lowercase: true },
    dob: { type: Date },
    gender: { type: String, enum: ["male", "female", "other", "unspecified"], default: "unspecified" },
    notes: { type: String, trim: true }, // brief history / allergies etc.
    preferredChannel: { type: String, enum: ["whatsapp", "sms", "email"], default: "email" },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

patientSchema.index({ phone: 1 }, { unique: true });

module.exports = mongoose.model("Patient", patientSchema);
