const mongoose = require("mongoose");

// A patient waiting for an earlier / any free slot. When a slot opens up (cancellation or reschedule)
// the oldest matching entry is offered it and has a limited time to accept.
const waitlistSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", default: null }, // null = any doctor
    fromDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // clinic-local dates
    toDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    note: { type: String, trim: true, maxlength: 300 },
    source: { type: String, enum: ["staff", "public"], default: "staff" },
    status: { type: String, enum: ["waiting", "offered", "booked", "cancelled", "expired"], default: "waiting", index: true },
    offer: {
      doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" },
      start: Date,
      durationMinutes: Number,
      expiresAt: Date,
    },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
  },
  { timestamps: true }
);

waitlistSchema.index({ clinic: 1, status: 1, createdAt: 1 });
waitlistSchema.index({ patient: 1, status: 1 });

module.exports = mongoose.model("Waitlist", waitlistSchema);
