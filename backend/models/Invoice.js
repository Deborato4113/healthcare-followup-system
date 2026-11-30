const crypto = require("crypto");
const mongoose = require("mongoose");

// All money fields are whole numbers in the smallest currency unit (paise / cents).
const money = { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: "Amounts must be whole numbers" } };

const lineSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: "Service" },
    description: { type: String, required: true, trim: true, maxlength: 200 },
    code: { type: String, trim: true, maxlength: 20 },
    quantity: { type: Number, required: true, min: 1, max: 10000, validate: { validator: Number.isInteger, message: "Quantity must be a whole number" } },
    unitPrice: { ...money, required: true },
    discount: money, // total discount on this line
    taxRate: { type: Number, default: 0, min: 0, max: 100 },
    taxable: money, // quantity * unitPrice - discount
    tax: money,
    total: money, // taxable + tax
  },
  { _id: false }
);

// Tax split by rate (what GST returns / VAT summaries need)
const breakupSchema = new mongoose.Schema(
  {
    rate: Number,
    taxable: money,
    tax: money,
    cgst: money,
    sgst: money,
    igst: money,
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true, index: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },

    // Assigned when the invoice is issued, never reused (even if the invoice is voided)
    number: { type: String, trim: true },
    financialYear: { type: String }, // e.g. "2026-27" (India) or "2026"
    seq: { type: Number },

    status: { type: String, enum: ["draft", "unpaid", "partial", "paid", "void"], default: "draft", index: true },
    issueDate: { type: Date },
    dueDate: { type: Date },

    lines: { type: [lineSchema], default: [] },
    currency: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
    interState: { type: Boolean, default: false }, // GST: IGST instead of CGST + SGST
    gross: money, // sum of quantity * unitPrice
    discountTotal: money,
    taxableTotal: money,
    taxTotal: money,
    cgstTotal: money,
    sgstTotal: money,
    igstTotal: money,
    taxBreakup: { type: [breakupSchema], default: [] },
    total: money,
    amountPaid: money,

    notes: { type: String, trim: true, maxlength: 1000 },

    // Copied when the invoice is issued, so later edits to the clinic or patient never change an old invoice
    snapshot: {
      clinicName: String,
      clinicAddress: String,
      clinicPhone: String,
      clinicEmail: String,
      taxName: String,
      taxId: String,
      gstSplit: Boolean,
      paymentInstructions: String,
      terms: String,
      patientName: String,
      patientPhone: String,
      patientEmail: String,
      doctorName: String,
    },

    voidedAt: { type: Date },
    voidReason: { type: String, trim: true, maxlength: 300 },
    sentAt: { type: Date },

    // Random token for the public payment link (never guessable, never contains patient data)
    payToken: { type: String, default: () => crypto.randomBytes(20).toString("hex"), index: true },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" },
  },
  { timestamps: true }
);

invoiceSchema.index({ clinic: 1, status: 1, issueDate: -1 });
invoiceSchema.index({ clinic: 1, patient: 1, createdAt: -1 });
// Invoice numbers are unique within a clinic (draft invoices have none yet)
invoiceSchema.index({ clinic: 1, number: 1 }, { unique: true, partialFilterExpression: { number: { $type: "string" } } });
// One non-void invoice per appointment: stops double billing by two people clicking "Create bill"
invoiceSchema.index(
  { appointment: 1 },
  { unique: true, partialFilterExpression: { appointment: { $type: "objectId" }, status: { $in: ["draft", "unpaid", "partial", "paid"] } } }
);

module.exports = mongoose.model("Invoice", invoiceSchema);
