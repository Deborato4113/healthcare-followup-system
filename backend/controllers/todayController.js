const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Visit = require("../models/Visit");
const Invoice = require("../models/Invoice");
const Service = require("../models/Service");
const Waitlist = require("../models/Waitlist");
const { DateTime } = require("luxon");
const { handleError } = require("../utils/http");
const { dayRange, ymdInZone } = require("../utils/time");
const { can } = require("../utils/permissions");
const { ACTIVE_STATUSES } = require("../utils/booking");

const DAY_MS = 24 * 60 * 60 * 1000;
const FOLLOW_UP_LOOKBACK_DAYS = 30;
const FOLLOW_UP_LIMIT = 12;

// How many of today's appointments are in each state. "waiting" = arrived and not yet seen.
function countToday(appointments) {
  const counts = { total: appointments.length, expected: 0, waiting: 0, done: 0, noShow: 0, cancelled: 0 };
  for (const a of appointments) {
    if (ACTIVE_STATUSES.includes(a.status)) {
      if (a.arrivedAt) counts.waiting += 1;
      else counts.expected += 1;
    } else if (a.status === "completed") counts.done += 1;
    else if (a.status === "no-show") counts.noShow += 1;
    else if (a.status === "cancelled") counts.cancelled += 1;
  }
  return counts;
}

// Patients whose doctor asked for a check-up on or before today (within the last month) and who have not
// booked since. Only names, contact details and the date: no clinical content, so front-desk roles can see it.
async function followUpsDue(clinicId, end, now, timezone) {
  const today = DateTime.fromISO(ymdInZone(now, timezone), { zone: timezone });
  const from = new Date(end.getTime() - FOLLOW_UP_LOOKBACK_DAYS * DAY_MS);
  const visits = await Visit.find({ clinic: clinicId, followUpDate: { $gte: from, $lte: end } })
    .populate("patient", "name phone messagingOptOut")
    .populate("doctor", "name")
    .sort({ followUpDate: -1 })
    .limit(100);

  const byPatient = new Map(); // newest follow-up per patient
  for (const v of visits) {
    const pid = String(v.patient?._id || "");
    if (pid && !byPatient.has(pid)) byPatient.set(pid, v);
  }
  if (byPatient.size === 0) return [];

  const upcoming = await Appointment.find({
    clinic: clinicId,
    patient: { $in: [...byPatient.keys()] },
    status: { $in: ACTIVE_STATUSES },
    scheduledAt: { $gte: now },
  }).select("patient");
  const rebooked = new Set(upcoming.map((a) => String(a.patient)));

  return [...byPatient.entries()]
    .filter(([pid]) => !rebooked.has(pid))
    .map(([, v]) => v)
    .sort((a, b) => new Date(a.followUpDate) - new Date(b.followUpDate))
    .slice(0, FOLLOW_UP_LIMIT)
    .map((v) => ({
      visitId: v._id,
      patient: { _id: v.patient._id, name: v.patient.name, phone: v.patient.phone },
      doctor: v.doctor ? { _id: v.doctor._id, name: v.doctor.name } : null,
      followUpDate: v.followUpDate,
      daysOverdue: Math.max(0, Math.round(today.diff(DateTime.fromISO(ymdInZone(v.followUpDate, timezone), { zone: timezone }), "days").days)),
    }));
}

// The "getting started" list for a new clinic. Admin only. Each item is just { key, done }:
// the screen decides the wording and the link.
async function setupChecklist(req) {
  const clinic = req.clinic;
  const [patients, appointments, services, team, me] = await Promise.all([
    Patient.countDocuments({ clinic: req.clinicId }),
    Appointment.countDocuments({ clinic: req.clinicId }),
    Service.countDocuments({ clinic: req.clinicId }),
    Doctor.countDocuments({ clinic: req.clinicId, active: true }),
    Doctor.findById(req.user._id).select("twoFactor.enabled"),
  ]);

  const messagingReady = Boolean(process.env.RESEND_API_KEY) || Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const backupsOn = Boolean(process.env.BACKUP_KEY) && String(process.env.BACKUP_SCHEDULE || "").toLowerCase() !== "off";

  const items = [
    { key: "details", done: Boolean(clinic.phone && clinic.address) },
    { key: "messaging", done: messagingReady },
    { key: "services", done: services > 0 },
    { key: "team", done: team > 1 },
    { key: "patient", done: patients > 0 },
    { key: "appointment", done: appointments > 0 },
    { key: "booking", done: Boolean(clinic.publicBooking?.enabled && clinic.slug) },
    { key: "twoFactor", done: Boolean(me?.twoFactor?.enabled) },
    { key: "backups", done: backupsOn },
  ];
  return { items, slug: clinic.slug || "" };
}

// GET /api/today
// Everything the front desk needs in the morning, in one call: today's schedule with who has arrived,
// the counts, patients due a follow-up, unpaid invoices and the waiting list. Times are the clinic's.
async function overview(req, res) {
  try {
    const clinic = req.clinic;
    const now = new Date();
    const { start, end } = dayRange(undefined, clinic.timezone);

    const appointments = await Appointment.find({ clinic: req.clinicId, scheduledAt: { $gte: start, $lte: end } })
      .populate("patient", "name phone email")
      .populate("doctor", "name specialization")
      .sort({ scheduledAt: 1 });

    const out = {
      now: now.toISOString(), // the server's clock, so screens do not depend on the device clock being right
      date: ymdInZone(now, clinic.timezone),
      timezone: clinic.timezone,
      counts: countToday(appointments),
      appointments,
      followUps: await followUpsDue(req.clinicId, end, now, req.clinic.timezone),
      waitlist: await Waitlist.countDocuments({ clinic: req.clinicId, status: { $in: ["waiting", "offered"] } }),
      unpaidInvoices: null,
      setup: null,
    };

    if (can(req.user.role, "billing.use")) {
      out.unpaidInvoices = await Invoice.countDocuments({ clinic: req.clinicId, status: { $in: ["unpaid", "partial"] } });
    }
    // (not in the demo: its steps, like backups and two-step sign-in, cannot be done there)
    if (req.user.role === "admin" && !clinic.isDemo) out.setup = await setupChecklist(req);

    res.json(out);
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { overview, countToday };
