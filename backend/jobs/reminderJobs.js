const cron = require("node-cron");
const Appointment = require("../models/Appointment");
const { notifyPatient } = require("../utils/notify");

const REMINDER_HOURS_BEFORE = parseInt(process.env.REMINDER_HOURS_BEFORE || "24", 10);
const FOLLOWUP_DAYS_AFTER = parseInt(process.env.FOLLOWUP_DAYS_AFTER || "3", 10);

// Sends a reminder to patients whose appointment falls within the reminder window
// and who haven't already been reminded.
async function sendUpcomingReminders() {
  const now = new Date();
  const windowStart = new Date(now.getTime() + (REMINDER_HOURS_BEFORE - 1) * 60 * 60 * 1000);
  const windowEnd = new Date(now.getTime() + (REMINDER_HOURS_BEFORE + 1) * 60 * 60 * 1000);

  const appointments = await Appointment.find({
    scheduledAt: { $gte: windowStart, $lte: windowEnd },
    status: { $in: ["scheduled", "confirmed"] },
    reminder24hSentAt: null,
  })
    .populate("patient")
    .populate("doctor");

  console.log(`[reminderJob] Found ${appointments.length} appointment(s) needing a 24h reminder`);

  for (const appt of appointments) {
    const dateStr = appt.scheduledAt.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    });

    const message =
      `Hi ${appt.patient.name}, this is a reminder for your appointment with ` +
      `Dr. ${appt.doctor.name} on ${dateStr}. Reply CONFIRM to confirm or CANCEL to cancel.`;

    const result = await notifyPatient({
      patient: appt.patient,
      type: "reminder_24h",
      textMessage: message,
      emailSubject: "Appointment Reminder",
      emailHtml: `<p>${message}</p>`,
      appointmentId: appt._id,
    });

    if (result.success) {
      appt.reminder24hSentAt = new Date();
      await appt.save();
    }
  }
}

// Sends a follow-up message N days after a completed appointment.
async function sendFollowUps() {
  const now = new Date();
  const cutoff = new Date(now.getTime() - FOLLOWUP_DAYS_AFTER * 24 * 60 * 60 * 1000);

  const appointments = await Appointment.find({
    status: "completed",
    completedAt: { $lte: cutoff },
    followUpSentAt: null,
  })
    .populate("patient")
    .populate("doctor");

  console.log(`[followUpJob] Found ${appointments.length} appointment(s) needing follow-up`);

  for (const appt of appointments) {
    const message =
      `Hi ${appt.patient.name}, following up on your recent visit with Dr. ${appt.doctor.name}. ` +
      `How are you feeling? Reply if you need a refill or would like to book a follow-up visit.`;

    const result = await notifyPatient({
      patient: appt.patient,
      type: "followup",
      textMessage: message,
      emailSubject: "How are you feeling?",
      emailHtml: `<p>${message}</p>`,
      appointmentId: appt._id,
    });

    if (result.success) {
      appt.followUpSentAt = new Date();
      await appt.save();
    }
  }
}

// Marks past "scheduled/confirmed" appointments that were never marked completed as no-show.
// Runs once a day - clinics should ideally mark completion manually, but this is a safety net.
async function autoFlagNoShows() {
  const now = new Date();
  const graceHours = 3; // give staff a few hours to mark completion before auto-flagging

  const cutoff = new Date(now.getTime() - graceHours * 60 * 60 * 1000);

  const result = await Appointment.updateMany(
    {
      status: { $in: ["scheduled", "confirmed"] },
      scheduledAt: { $lte: cutoff },
    },
    { $set: { status: "no-show" } }
  );

  if (result.modifiedCount > 0) {
    console.log(`[noShowJob] Auto-flagged ${result.modifiedCount} appointment(s) as no-show`);
  }
}

function startCronJobs() {
  // Every 30 minutes: check for appointments needing a 24h reminder
  cron.schedule("*/30 * * * *", () => {
    sendUpcomingReminders().catch((err) => console.error("[reminderJob] error:", err.message));
  });

  // Once daily at 10:00 AM IST-ish server time: send follow-ups
  cron.schedule("0 10 * * *", () => {
    sendFollowUps().catch((err) => console.error("[followUpJob] error:", err.message));
  });

  // Every hour: auto-flag no-shows
  cron.schedule("0 * * * *", () => {
    autoFlagNoShows().catch((err) => console.error("[noShowJob] error:", err.message));
  });

  console.log("Cron jobs scheduled: reminders (30 min), follow-ups (daily 10am), no-show flagging (hourly)");
}

module.exports = { startCronJobs, sendUpcomingReminders, sendFollowUps, autoFlagNoShows };
