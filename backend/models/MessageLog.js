const mongoose = require("mongoose");

const messageLogSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
    type: {
      type: String,
      enum: [
        "reminder_24h",
        "followup",
        "manual",
        "booking_confirmation",
        "rescheduled",
        "inbound_reply",
        "reply_ack",
        "waitlist_offer",
        "feedback_request",
        "invoice",
        "payment_receipt",
      ],
      required: true,
    },
    channel: { type: String, enum: ["whatsapp", "sms", "email"], required: true },
    status: { type: String, enum: ["sent", "failed", "delivered", "read", "skipped"], default: "sent" },
    content: { type: String },
    providerResponse: { type: mongoose.Schema.Types.Mixed }, // raw API response for debugging
    // Delivery tracking: the provider's id for this message, and when it was delivered / read
    providerMessageId: { type: String },
    deliveredAt: { type: Date },
    readAt: { type: Date },
    errorMessage: { type: String },
  },
  { timestamps: true }
);

messageLogSchema.index({ patient: 1, createdAt: -1 });
messageLogSchema.index({ appointment: 1 });
messageLogSchema.index({ providerMessageId: 1 }, { sparse: true });
messageLogSchema.index({ clinic: 1, createdAt: -1 });

module.exports = mongoose.model("MessageLog", messageLogSchema);
