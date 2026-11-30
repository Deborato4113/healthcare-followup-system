const Job = require("../models/Job");
const Clinic = require("../models/Clinic");
const { HttpError, handleError } = require("../utils/http");
const { parsePaging, pageInfo } = require("../utils/paginate");
const { retryJob } = require("../utils/queue");
const { notifyStaff } = require("../utils/inbox");
const { audit } = require("../utils/audit");

const LABELS = {
  reminders: "Appointment reminders",
  followUps: "Follow-up messages",
  noShows: "No-show flagging",
  feedback: "Feedback requests",
  waitlist: "Waiting-list offers",
  backup: "Encrypted backup",
};

// Admins see their own clinic's jobs and the system-wide ones (reminder runs, backups)
const visible = (req) => ({ $or: [{ clinic: req.clinicId }, { clinic: null }] });

const present = (j) => ({
  _id: j._id,
  name: j.name,
  label: LABELS[j.name] || j.name,
  status: j.status,
  attempts: j.attempts,
  maxAttempts: j.maxAttempts,
  runAt: j.runAt,
  startedAt: j.startedAt,
  finishedAt: j.finishedAt,
  lastError: j.lastError,
  result: j.result,
  createdAt: j.createdAt,
});

// GET /api/jobs?status=&name=&page=&limit=
async function listJobs(req, res) {
  try {
    const filter = visible(req);
    if (req.query.status !== undefined) {
      if (!["queued", "running", "done", "failed"].includes(req.query.status)) throw new HttpError(400, "Invalid status");
      filter.status = req.query.status;
    }
    if (req.query.name !== undefined) {
      if (!Object.keys(LABELS).includes(req.query.name)) throw new HttpError(400, "Invalid job name");
      filter.name = req.query.name;
    }
    const paging = parsePaging({ ...req.query, page: req.query.page || 1 }, { defaultLimit: 25, maxLimit: 100 });
    const [items, total, failed, lastBackup] = await Promise.all([
      Job.find(filter).sort({ createdAt: -1 }).skip(paging.skip).limit(paging.limit).lean(),
      Job.countDocuments(filter),
      Job.countDocuments({ ...visible(req), status: "failed" }),
      Job.findOne({ name: "backup", status: "done" }).sort({ finishedAt: -1 }).lean(),
    ]);
    res.json({
      items: items.map(present),
      failed,
      backups: {
        scheduled: Boolean(process.env.BACKUP_KEY) && process.env.BACKUP_SCHEDULE !== "off",
        last: lastBackup ? { at: lastBackup.finishedAt, ...(lastBackup.result || {}) } : null,
      },
      ...pageInfo(total, paging),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/jobs/:id/retry
async function retry(req, res) {
  try {
    const job = await retryJob(req.params.id, visible(req));
    if (!job) throw new HttpError(404, "Only a failed job can be retried");
    audit(req, "retry", "job", job._id, `Retried background job ${LABELS[job.name] || job.name}`);
    res.json(present(job));
  } catch (err) {
    handleError(res, err);
  }
}

// Used by the queue when a job gives up for good: tell the admins who can act on it
async function alertAdminsOfFailedJob(job) {
  const label = LABELS[job.name] || job.name;
  const alert = {
    type: "system",
    title: `Background task failed: ${label}`,
    body: String(job.lastError || "").slice(0, 200),
    link: "/jobs",
    roles: ["admin"],
    dedupeHours: 6,
  };
  if (job.clinic) return notifyStaff(job.clinic, alert);
  const clinics = await Clinic.find({ active: true }).select("_id").lean();
  for (const c of clinics) await notifyStaff(c._id, alert);
}

module.exports = { listJobs, retry, alertAdminsOfFailedJob, LABELS };
