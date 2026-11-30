const mongoose = require("mongoose");

// Atomic sequence counters. The invoice number of a clinic for a financial year comes from one document
// here (_id = "invoice:<clinicId>:<year label>"), incremented with a single findOneAndUpdate, so two
// invoices issued at the same moment can never get the same number.
const counterSchema = new mongoose.Schema({
  _id: { type: String },
  seq: { type: Number, default: 0 },
});

module.exports = mongoose.model("Counter", counterSchema);
