const mongoose = require("mongoose");

const appointmentSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true, index: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    scheduledAt: { type: Date, required: true, index: true },
    durationMinutes: { type: Number, min: 5, max: 480 }, // missing on old records = the clinic's slot length
    reason: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ["scheduled", "confirmed", "completed", "no-show", "cancelled"],
      default: "scheduled",
      index: true,
    },
    // Reminder tracking so cron jobs never double-send
    reminder24hSentAt: { type: Date, default: null },
    followUpSentAt: { type: Date, default: null },
    // Failed-send counters so a permanently failing message is not retried forever
    reminderAttempts: { type: Number, default: 0 },
    followUpAttempts: { type: Number, default: 0 },
    // If patient replies to confirm/cancel via WhatsApp/SMS webhook
    confirmationResponse: {
      type: String,
      enum: ["pending", "confirmed", "cancelled"],
      default: "pending",
    },
    completedAt: { type: Date, default: null },
    // Front desk: when the patient arrived (set with one tap), and the last time staff sent a reminder by hand
    arrivedAt: { type: Date, default: null },
    manualReminderAt: { type: Date, default: null },
    // The last one-tap status change (Done / No-show / Attended), kept briefly so staff can undo a slip
    statusUndo: {
      from: { type: String, default: null },
      to: { type: String, default: null },
      at: { type: Date, default: null },
    },
    cancelReason: { type: String, trim: true, maxlength: 500 },
    source: { type: String, enum: ["staff", "public", "waitlist", "recurring"], default: "staff" },
    series: { type: mongoose.Schema.Types.ObjectId, index: true }, // shared by the visits of a repeating series
    feedbackToken: { type: String, index: true, sparse: true },
    feedbackSentAt: { type: Date, default: null },
    feedbackAttempts: { type: Number, default: 0 },
    rescheduleCount: { type: Number, default: 0 },
    rescheduledFrom: { type: Date, default: null }, // previous start time, for the most recent reschedule
  },
  { timestamps: true }
);

appointmentSchema.index({ clinic: 1, scheduledAt: 1 });
appointmentSchema.index({ clinic: 1, doctor: 1, scheduledAt: 1 });
appointmentSchema.index({ scheduledAt: 1, status: 1 });

module.exports = mongoose.model("Appointment", appointmentSchema);
