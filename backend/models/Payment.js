const mongoose = require("mongoose");

// Money received against an invoice (smallest currency unit). Payments are never edited or deleted:
// a mistake is "reversed", which keeps the history for the audit trail.
const paymentSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice", required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },

    amount: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: "Amount must be a whole number" } },
    currency: { type: String, uppercase: true },
    method: { type: String, enum: ["cash", "upi", "card", "bank", "online", "insurance", "other"], required: true },
    reference: { type: String, trim: true, maxlength: 100 }, // UPI ref, cheque no, card slip...
    receivedAt: { type: Date, default: Date.now, index: true },
    note: { type: String, trim: true, maxlength: 300 },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" }, // missing for online payments

    // received  = counted towards the invoice
    // reversed  = entered by mistake, no longer counted
    // unapplied = an online payment that arrived after the invoice was already settled (needs a refund)
    status: { type: String, enum: ["received", "reversed", "unapplied"], default: "received", index: true },
    reversedAt: { type: Date },
    reversalReason: { type: String, trim: true, maxlength: 300 },

    razorpay: {
      orderId: String,
      paymentId: String,
    },
  },
  { timestamps: true }
);

// The same Razorpay payment can arrive twice (checkout return AND webhook); only one record may exist
paymentSchema.index(
  { clinic: 1, "razorpay.paymentId": 1 },
  { unique: true, partialFilterExpression: { "razorpay.paymentId": { $type: "string" } } }
);

module.exports = mongoose.model("Payment", paymentSchema);
