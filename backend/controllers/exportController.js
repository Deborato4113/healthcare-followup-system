const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const MessageLog = require("../models/MessageLog");
const { HttpError, isObjectId, handleError } = require("../utils/http");
const { toCsv } = require("../utils/csv");
const { audit } = require("../utils/audit");
const { dayRange, ymdInZone } = require("../utils/time");
const { messageFilter } = require("./messageController");

const MAX_EXPORT_ROWS = 50000;

function sendCsv(res, filename, csv) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(csv);
}

const ymd = (d, tz) => (d ? ymdInZone(new Date(d), tz) : "");
const stamp = (d, tz) => {
  if (!d) return "";
  const date = new Date(d);
  return `${ymdInZone(date, tz)} ${date.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}`;
};

// GET /api/export/patients.csv
async function exportPatients(req, res) {
  try {
    const patients = await Patient.find({ clinic: req.clinicId }).sort({ name: 1 }).limit(MAX_EXPORT_ROWS).lean();
    const tz = req.clinic.timezone;
    const csv = toCsv(
      ["Name", "Phone", "Email", "Date of birth", "Gender", "Blood group", "Allergies", "Medications", "Preferred channel", "Language", "Opted out of messages", "Added on"],
      patients.map((p) => [
        p.name, p.phone, p.email, ymd(p.dob, tz), p.gender, p.bloodGroup,
        (p.allergies || []).join("; "), (p.currentMedications || []).join("; "),
        p.preferredChannel, p.language, p.messagingOptOut ? "yes" : "no", ymd(p.createdAt, tz),
      ])
    );
    audit(req, "export", "patient", undefined, `Exported ${patients.length} patient record(s)`);
    sendCsv(res, "patients.csv", csv);
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/export/appointments.csv?from=&to=&status=&doctor=
async function exportAppointments(req, res) {
  try {
    const tz = req.clinic.timezone;
    const filter = { clinic: req.clinicId };
    if (req.query.status !== undefined) {
      if (!["scheduled", "confirmed", "completed", "no-show", "cancelled"].includes(req.query.status)) throw new HttpError(400, "Invalid status");
      filter.status = req.query.status;
    }
    if (req.query.doctor !== undefined) {
      if (!isObjectId(req.query.doctor)) throw new HttpError(400, "Invalid doctor");
      filter.doctor = req.query.doctor;
    }
    if (req.query.from !== undefined || req.query.to !== undefined) {
      filter.scheduledAt = {};
      if (req.query.from !== undefined) {
        const r = dayRange(req.query.from, tz);
        if (!r) throw new HttpError(400, "Invalid 'from' date");
        filter.scheduledAt.$gte = r.start;
      }
      if (req.query.to !== undefined) {
        const r = dayRange(req.query.to, tz);
        if (!r) throw new HttpError(400, "Invalid 'to' date");
        filter.scheduledAt.$lte = r.end;
      }
    }
    const appointments = await Appointment.find(filter)
      .populate("patient", "name phone")
      .populate("doctor", "name")
      .sort({ scheduledAt: 1 })
      .limit(MAX_EXPORT_ROWS);
    const csv = toCsv(
      ["Date and time", "Patient", "Phone", "Doctor", "Status", "Reason", "Booked via", "Reminder sent", "Patient reply"],
      appointments.map((a) => [
        stamp(a.scheduledAt, tz), a.patient?.name, a.patient?.phone, a.doctor?.name, a.status, a.reason,
        a.source, a.reminder24hSentAt ? "yes" : "no", a.confirmationResponse,
      ])
    );
    audit(req, "export", "appointment", undefined, `Exported ${appointments.length} appointment(s)`);
    sendCsv(res, "appointments.csv", csv);
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/export/messages.csv?status=&channel=&type=&from=&to=
async function exportMessages(req, res) {
  try {
    const tz = req.clinic.timezone;
    const messages = await MessageLog.find(messageFilter(req))
      .populate("patient", "name phone")
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_ROWS);
    const csv = toCsv(
      ["Sent at", "Patient", "Phone", "Type", "Channel", "Status", "Delivered at", "Read at", "Problem"],
      messages.map((m) => [stamp(m.createdAt, tz), m.patient?.name, m.patient?.phone, m.type, m.channel, m.status, stamp(m.deliveredAt, tz), stamp(m.readAt, tz), m.errorMessage])
    );
    audit(req, "export", "message", undefined, `Exported ${messages.length} message log row(s)`);
    sendCsv(res, "messages.csv", csv);
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { exportPatients, exportAppointments, exportMessages };
