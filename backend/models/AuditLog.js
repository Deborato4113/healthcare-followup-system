const mongoose = require("mongoose");

// Append-only record of who accessed or changed what. Summaries never contain clinical content.
const auditLogSchema = new mongoose.Schema(
  {
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" },
    userName: { type: String },
    userRole: { type: String },
    action: { type: String, required: true, maxlength: 40 },
    entity: { type: String, required: true, maxlength: 40 },
    entityId: { type: String, maxlength: 40 },
    summary: { type: String, maxlength: 300 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ clinic: 1, createdAt: -1 });
auditLogSchema.index({ clinic: 1, entity: 1, entityId: 1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
