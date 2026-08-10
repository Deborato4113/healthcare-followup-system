const mongoose = require("mongoose");

const messageLogSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
    type: {
      type: String,
      enum: ["reminder_24h", "followup", "manual", "booking_confirmation"],
      required: true,
    },
    channel: { type: String, enum: ["whatsapp", "sms", "email"], required: true },
    status: { type: String, enum: ["sent", "failed", "delivered", "read"], default: "sent" },
    content: { type: String },
    providerResponse: { type: mongoose.Schema.Types.Mixed }, // raw API response for debugging
    errorMessage: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model("MessageLog", messageLogSchema);
