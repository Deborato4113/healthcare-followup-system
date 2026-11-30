const cron = require("node-cron");
const Appointment = require("../models/Appointment");
const Clinic = require("../models/Clinic");
const crypto = require("crypto");
const { notifyPatient, frontendUrl } = require("../utils/notify");
const { currentHourInZone, DAY_MS } = require("../utils/time");
const { formatDoctor } = require("../utils/text");
const { compose, formatWhen } = require("../utils/messages");
const { processWaitlist } = require("../utils/waitlist");
const { enqueue, registerHandler, startWorker } = require("../utils/queue");

const HOUR_MS = 60 * 60 * 1000;
const FOLLOWUP_SEND_HOUR = 10; // local hour (in each clinic's own timezone) at which follow-ups go out

function intEnv(name, fallback) {
  const n = parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

// Operator-level safety limits (per-clinic timing lives in Clinic.settings)
const FOLLOWUP_MAX_AGE_DAYS = intEnv("FOLLOWUP_MAX_AGE_DAYS", 14); // don't send stale follow-ups
const NOSHOW_LOOKBACK_HOURS = intEnv("NOSHOW_LOOKBACK_HOURS", 48); // only look at recent past appointments
const MAX_SEND_ATTEMPTS = intEnv("MAX_SEND_ATTEMPTS", 3);
const MIN_BOOKING_AGE_MS = HOUR_MS; // skip reminder for appointments booked within the last hour

// Prevents a slow run from overlapping with the next scheduled run in this process.
const running = new Set();
async function runExclusive(name, fn) {
  if (running.has(name)) {
    console.log(`[${name}] previous run still in progress, skipping`);
    return;
  }
  running.add(name);
  try {
    await fn();
  } finally {
    running.delete(name);
  }
}

// Runs fn(clinic) for every active clinic; one clinic failing never stops the others.
async function forEachClinic(name, fn) {
  const clinics = await Clinic.find({ active: true });
  for (const clinic of clinics) {
    try {
      await fn(clinic);
    } catch (err) {
      console.error(`[${name}] clinic ${clinic._id} failed:`, err.message);
    }
  }
}

// Sends a reminder for every appointment that starts within the clinic's reminder window and
// hasn't been reminded yet. Appointments booked at short notice are therefore still covered.
//
// Each appointment is "claimed" atomically (reminder24hSentAt set) BEFORE sending, so two
// overlapping runs / two server instances can never send the same reminder twice. If the send
// fails the claim is released and the attempt counter is increased (up to MAX_SEND_ATTEMPTS).
async function remindClinic(clinic) {
  const now = new Date();
  const horizon = new Date(now.getTime() + clinic.settings.reminderHoursBefore * HOUR_MS);

  const candidates = await Appointment.find({
    clinic: clinic._id,
    scheduledAt: { $gt: now, $lte: horizon },
    status: { $in: ["scheduled", "confirmed"] },
    reminder24hSentAt: null,
    reminderAttempts: { $not: { $gte: MAX_SEND_ATTEMPTS } },
    createdAt: { $lte: new Date(now.getTime() - MIN_BOOKING_AGE_MS) },
  }).select("_id");

  if (candidates.length) {
    console.log(`[reminderJob] ${clinic.name}: ${candidates.length} appointment(s) need a reminder`);
  }

  for (const { _id } of candidates) {
    try {
      const appt = await Appointment.findOneAndUpdate(
        { _id, reminder24hSentAt: null, status: { $in: ["scheduled", "confirmed"] } },
        { $set: { reminder24hSentAt: new Date() } },
        { new: true }
      )
        .populate("patient")
        .populate("doctor");

      if (!appt) continue; // someone else claimed it, or its status changed

      if (!appt.patient || !appt.doctor) {
        console.warn(`[reminderJob] Appointment ${_id} has a missing patient/doctor, skipping`);
        continue; // stays claimed so it is not retried every run
      }

      const when = formatWhen(appt.scheduledAt, clinic, appt.patient.language);
      const doctorName = formatDoctor(appt.doctor.name);
      const m = compose("reminder", appt.patient, { clinic: clinic.name, doctor: doctorName, when });

      const result = await notifyPatient({
        patient: appt.patient,
        type: "reminder_24h",
        ...m,
        templateParams: [appt.patient.name, doctorName, when],
        appointmentId: appt._id,
      });

      if (!result.success) {
        await Appointment.updateOne({ _id }, { $set: { reminder24hSentAt: null }, $inc: { reminderAttempts: 1 } });
      }
    } catch (err) {
      console.error(`[reminderJob] Failed for appointment ${_id}:`, err.message);
      await Appointment.updateOne(
        { _id, reminder24hSentAt: { $ne: null } },
        { $set: { reminder24hSentAt: null }, $inc: { reminderAttempts: 1 } }
      ).catch(() => {});
    }
  }
}

async function sendUpcomingReminders() {
  await forEachClinic("reminderJob", remindClinic);
}

// Sends a follow-up `followUpDaysAfter` days after a completed appointment (but not for visits older
// than FOLLOWUP_MAX_AGE_DAYS, so enabling the system doesn't message old history).
// Each clinic receives its follow-ups at 10:00 local time; pass { force: true } to skip that check.
async function followUpClinic(clinic) {
  const now = new Date();
  const newest = new Date(now.getTime() - clinic.settings.followUpDaysAfter * DAY_MS);
  const oldest = new Date(now.getTime() - FOLLOWUP_MAX_AGE_DAYS * DAY_MS);

  const candidates = await Appointment.find({
    clinic: clinic._id,
    status: "completed",
    completedAt: { $lte: newest, $gte: oldest },
    followUpSentAt: null,
    followUpAttempts: { $not: { $gte: MAX_SEND_ATTEMPTS } },
  }).select("_id");

  if (candidates.length) {
    console.log(`[followUpJob] ${clinic.name}: ${candidates.length} appointment(s) need a follow-up`);
  }

  for (const { _id } of candidates) {
    try {
      const appt = await Appointment.findOneAndUpdate(
        { _id, status: "completed", followUpSentAt: null },
        { $set: { followUpSentAt: new Date() } },
        { new: true }
      )
        .populate("patient")
        .populate("doctor");

      if (!appt) continue;

      if (!appt.patient || !appt.doctor) {
        console.warn(`[followUpJob] Appointment ${_id} has a missing patient/doctor, skipping`);
        continue;
      }

      const doctorName = formatDoctor(appt.doctor.name);
      const m = compose("followup", appt.patient, { clinic: clinic.name, doctor: doctorName });

      const result = await notifyPatient({
        patient: appt.patient,
        type: "followup",
        ...m,
        templateParams: [appt.patient.name, doctorName],
        appointmentId: appt._id,
      });

      if (!result.success) {
        await Appointment.updateOne({ _id }, { $set: { followUpSentAt: null }, $inc: { followUpAttempts: 1 } });
      }
    } catch (err) {
      console.error(`[followUpJob] Failed for appointment ${_id}:`, err.message);
      await Appointment.updateOne(
        { _id, followUpSentAt: { $ne: null } },
        { $set: { followUpSentAt: null }, $inc: { followUpAttempts: 1 } }
      ).catch(() => {});
    }
  }
}

async function sendFollowUps({ force = false } = {}) {
  await forEachClinic("followUpJob", async (clinic) => {
    if (!force && currentHourInZone(clinic.timezone) !== FOLLOWUP_SEND_HOUR) return;
    await followUpClinic(clinic);
  });
}

// Asks for a rating `feedbackHoursAfter` hours after a visit was completed (only for the last
// FEEDBACK_MAX_AGE_DAYS days). Same claim-before-send pattern as reminders.
const FEEDBACK_MAX_AGE_DAYS = intEnv("FEEDBACK_MAX_AGE_DAYS", 3);

async function feedbackForClinic(clinic) {
  if (clinic.settings.feedbackEnabled === false) return;
  const now = Date.now();
  const newest = new Date(now - (clinic.settings.feedbackHoursAfter || 2) * HOUR_MS);
  const oldest = new Date(now - FEEDBACK_MAX_AGE_DAYS * DAY_MS);

  const candidates = await Appointment.find({
    clinic: clinic._id,
    status: "completed",
    completedAt: { $lte: newest, $gte: oldest },
    feedbackSentAt: null,
    feedbackAttempts: { $not: { $gte: MAX_SEND_ATTEMPTS } },
  }).select("_id");

  for (const { _id } of candidates) {
    try {
      const token = crypto.randomBytes(18).toString("hex");
      const appt = await Appointment.findOneAndUpdate(
        { _id, status: "completed", feedbackSentAt: null },
        { $set: { feedbackSentAt: new Date(), feedbackToken: token } },
        { new: true }
      )
        .populate("patient")
        .populate("doctor");
      if (!appt || !appt.patient || !appt.doctor) continue;

      const m = compose("feedback", appt.patient, {
        clinic: clinic.name,
        doctor: formatDoctor(appt.doctor.name),
        link: `${frontendUrl()}/feedback/${token}`,
      });
      const result = await notifyPatient({
        patient: appt.patient,
        type: "feedback_request",
        ...m,
        templateParams: [appt.patient.name, formatDoctor(appt.doctor.name), `${frontendUrl()}/feedback/${token}`],
        appointmentId: appt._id,
      });
      if (!result.success) {
        await Appointment.updateOne({ _id }, { $set: { feedbackSentAt: null }, $inc: { feedbackAttempts: 1 } });
      }
    } catch (err) {
      console.error(`[feedbackJob] Failed for appointment ${_id}:`, err.message);
      await Appointment.updateOne(
        { _id, feedbackSentAt: { $ne: null } },
        { $set: { feedbackSentAt: null }, $inc: { feedbackAttempts: 1 } }
      ).catch(() => {});
    }
  }
}

async function sendFeedbackRequests() {
  await forEachClinic("feedbackJob", feedbackForClinic);
}

// Safety net: flags recent appointments that were never marked completed/cancelled as no-show.
// Only appointments from the last NOSHOW_LOOKBACK_HOURS are considered - older unresolved
// records are left for staff to review rather than silently rewritten.
async function flagNoShowsForClinic(clinic) {
  const now = Date.now();
  const grace = clinic.settings.noShowGraceHours;
  const cutoff = new Date(now - grace * HOUR_MS);
  const oldest = new Date(now - (grace + NOSHOW_LOOKBACK_HOURS) * HOUR_MS);

  const result = await Appointment.updateMany(
    {
      clinic: clinic._id,
      status: { $in: ["scheduled", "confirmed"] },
      scheduledAt: { $lte: cutoff, $gte: oldest },
    },
    { $set: { status: "no-show" } }
  );

  if (result.modifiedCount > 0) {
    console.log(`[noShowJob] ${clinic.name}: auto-flagged ${result.modifiedCount} appointment(s) as no-show`);
  }
}

async function autoFlagNoShows() {
  await forEachClinic("noShowJob", flagNoShowsForClinic);
}

// ---- Scheduling --------------------------------------------------------------------
// The clocks below do not run the work themselves: each tick puts ONE job in the queue (utils/queue.js),
// keyed by its time slot. If several server instances run, they all try to queue the same key and only
// the first succeeds, so each run happens once. The queue worker then runs it, retries it if it fails,
// and keeps a record admins can see under Background jobs.

const TASKS = {
  reminders: { cron: "*/30 * * * *", run: sendUpcomingReminders, label: "Appointment reminders" },
  followUps: { cron: "0 * * * *", run: () => sendFollowUps(), label: "Follow-up messages" },
  noShows: { cron: "5 * * * *", run: autoFlagNoShows, label: "No-show flagging" },
  feedback: { cron: "15,45 * * * *", run: sendFeedbackRequests, label: "Feedback requests" },
  waitlist: { cron: "*/10 * * * *", run: processWaitlist, label: "Waiting-list offers" },
};

const slotKey = (name, date = new Date()) => `${name}:${new Date(Math.floor(date.getTime() / 60000) * 60000).toISOString()}`;

async function scheduleRun(name, date = new Date()) {
  try {
    await enqueue(name, {}, { uniqueKey: slotKey(name, date), maxAttempts: 3 });
  } catch (err) {
    console.error(`[schedule] could not queue ${name}:`, err.message);
  }
}

function registerJobHandlers() {
  for (const [name, task] of Object.entries(TASKS)) {
    registerHandler(name, async () => {
      await runExclusive(name, task.run);
      return { ok: true };
    });
  }
  registerBackupJob();
}

function startCronJobs() {
  registerJobHandlers();
  for (const [name, task] of Object.entries(TASKS)) {
    cron.schedule(task.cron, () => scheduleRun(name));
  }
  if (backupsEnabled()) {
    cron.schedule(process.env.BACKUP_CRON || "30 2 * * *", () => scheduleRun("backup"));
  }
  startWorker();
  console.log(
    `Scheduled: reminders every 30 min, follow-ups (10:00 clinic time), feedback requests, waiting list every 10 min, no-show flagging hourly${
      backupsEnabled() ? `, encrypted backup (${process.env.BACKUP_CRON || "30 2 * * *"})` : ""
    }`
  );
}

// ---- Nightly encrypted backup (only when BACKUP_KEY is set) ------------------------------
const backupsEnabled = () => Boolean(process.env.BACKUP_KEY) && process.env.BACKUP_SCHEDULE !== "off";

function registerBackupJob() {
  registerHandler(
    "backup",
    async () => {
      const mongoose = require("mongoose");
      const { createBackup, pruneBackups } = require("../utils/backup");
      const dir = process.env.BACKUP_DIR || "./backups";
      const { file, collections, bytes } = await createBackup({ db: mongoose.connection.db, dir, passphrase: process.env.BACKUP_KEY });
      const removed = await pruneBackups(dir, parseInt(process.env.BACKUP_KEEP, 10) || 14);
      return {
        file: require("path").basename(file),
        bytes,
        records: Object.values(collections).reduce((sum, n) => sum + n, 0),
        removedOld: removed.length,
      };
    },
    { lockMs: 60 * 60 * 1000 }
  );
}

module.exports = {
  startCronJobs,
  registerJobHandlers,
  scheduleRun,
  slotKey,
  TASKS,
  sendUpcomingReminders,
  sendFollowUps,
  sendFeedbackRequests,
  autoFlagNoShows,
};
