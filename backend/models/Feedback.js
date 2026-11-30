const mongoose = require("mongoose");

// One rating per completed appointment, submitted by the patient through a private link.
const feedbackSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true, index: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment", required: true, unique: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 1000 },
  },
  { timestamps: true }
);

feedbackSchema.index({ clinic: 1, createdAt: -1 });
feedbackSchema.index({ clinic: 1, doctor: 1 });

module.exports = mongoose.model("Feedback", feedbackSchema);
