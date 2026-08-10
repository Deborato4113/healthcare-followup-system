const mongoose = require("mongoose");

const appointmentSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true },
    scheduledAt: { type: Date, required: true, index: true },
    reason: { type: String, trim: true },
    status: {
      type: String,
      enum: ["scheduled", "confirmed", "completed", "no-show", "cancelled"],
      default: "scheduled",
      index: true,
    },
    // Reminder tracking so cron jobs never double-send
    reminder24hSentAt: { type: Date, default: null },
    followUpSentAt: { type: Date, default: null },
    // If patient replies to confirm/cancel via WhatsApp/SMS webhook
    confirmationResponse: {
      type: String,
      enum: ["pending", "confirmed", "cancelled"],
      default: "pending",
    },
    completedAt: { type: Date, default: null },
    cancelReason: { type: String, trim: true },
  },
  { timestamps: true }
);

appointmentSchema.index({ scheduledAt: 1, status: 1 });

module.exports = mongoose.model("Appointment", appointmentSchema);
