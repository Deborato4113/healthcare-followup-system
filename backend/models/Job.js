const mongoose = require("mongoose");

// A unit of background work (a reminder run, a nightly backup...). Stored in MongoDB so that:
//  - work survives a restart, and failed work is retried with increasing waits;
//  - with several server instances, each job runs exactly once (claimed atomically);
//  - admins can see what ran, what failed and why, and retry it.
const jobSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 80 }, // which handler runs it, e.g. "reminders"
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    clinic: { type: mongoose.Schema.Types.ObjectId, ref: "Clinic" }, // empty = system-wide work
    status: { type: String, enum: ["queued", "running", "done", "failed"], default: "queued" },
    runAt: { type: Date, default: Date.now }, // not before this time
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    // Set while a worker holds the job; if the worker dies, another may take it once this has passed
    lockedUntil: { type: Date },
    lockedBy: { type: String },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    lastError: { type: String, maxlength: 1000 },
    result: { type: mongoose.Schema.Types.Mixed },
    // Optional: the same key can only be queued once (e.g. "reminders:2026-11-28T10:30"), which is what
    // stops two server instances from both scheduling the same run
    uniqueKey: { type: String },
    // Finished jobs delete themselves later (done after 14 days, failed after 90)
    expireAt: { type: Date },
  },
  { timestamps: true }
);

jobSchema.index({ status: 1, runAt: 1 });
jobSchema.index({ status: 1, lockedUntil: 1 });
jobSchema.index({ uniqueKey: 1 }, { unique: true, sparse: true });
jobSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
jobSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Job", jobSchema);
