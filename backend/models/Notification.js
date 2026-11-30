const mongoose = require("mongoose");

// An in-app alert for the clinic's staff ("new online booking", "payment received"...).
// One document serves everyone who may see it; `readBy` records who has opened it.
const notificationSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true },
    type: {
      type: String,
      enum: ["booking", "patient_reply", "opt_out", "payment", "message_failed", "feedback", "system"],
      required: true,
    },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, maxlength: 400 },
    link: { type: String, maxlength: 200 }, // an in-app path such as /billing/<id>
    roles: { type: [String], required: true }, // who can see it
    readBy: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

notificationSchema.index({ clinic: 1, createdAt: -1 });
// Old alerts clean themselves up after 60 days
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 3600 });

module.exports = mongoose.model("Notification", notificationSchema);
