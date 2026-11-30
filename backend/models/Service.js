const mongoose = require("mongoose");

// The clinic's price list: consultation, dressing, ECG, lab tests... Used to fill invoice lines quickly.
// Prices are stored in the smallest currency unit (paise / cents) as whole numbers, never as decimals.
const serviceSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    price: { type: Number, required: true, min: 0, max: 100000000000, validate: { validator: Number.isInteger, message: "Price must be a whole number of paise/cents" } },
    taxRate: { type: Number, default: 0, min: 0, max: 100 }, // percent, e.g. 0, 5, 12, 18
    code: { type: String, trim: true, maxlength: 20 }, // SAC / HSN code (India) or any internal code
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

serviceSchema.index({ clinic: 1, active: 1, name: 1 });

module.exports = mongoose.model("Service", serviceSchema);
