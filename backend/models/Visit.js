const mongoose = require("mongoose");

// One consultation: vitals, diagnosis, notes and prescription. Readable only by admins and doctors.
const prescriptionSchema = new mongoose.Schema({
  drug: { type: String, required: true, trim: true, maxlength: 200 },
  dose: { type: String, trim: true, maxlength: 100 },
  frequency: { type: String, trim: true, maxlength: 100 },
  duration: { type: String, trim: true, maxlength: 100 },
  instructions: { type: String, trim: true, maxlength: 300 },
});

const visitSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true, index: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
    visitDate: { type: Date, default: Date.now },

    vitals: {
      bpSystolic: { type: Number, min: 40, max: 300 },
      bpDiastolic: { type: Number, min: 20, max: 200 },
      pulse: { type: Number, min: 20, max: 300 },
      temperatureC: { type: Number, min: 25, max: 45 },
      spo2: { type: Number, min: 30, max: 100 },
      weightKg: { type: Number, min: 0.3, max: 500 },
      heightCm: { type: Number, min: 20, max: 280 },
    },

    complaint: { type: String, trim: true, maxlength: 2000 },
    diagnosis: { type: String, trim: true, maxlength: 2000 },
    notes: { type: String, trim: true, maxlength: 5000 },
    prescriptions: {
      type: [prescriptionSchema],
      default: [],
      validate: { validator: (v) => v.length <= 30, message: "A visit can have at most 30 medicines" },
    },
    advice: { type: String, trim: true, maxlength: 2000 },
    followUpDate: { type: Date },
  },
  { timestamps: true }
);

visitSchema.index({ clinic: 1, patient: 1, visitDate: -1 });
visitSchema.index({ appointment: 1 }, { unique: true, partialFilterExpression: { appointment: { $type: "objectId" } } });

module.exports = mongoose.model("Visit", visitSchema);
