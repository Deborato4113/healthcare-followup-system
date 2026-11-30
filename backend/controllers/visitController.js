const Visit = require("../models/Visit");
const Appointment = require("../models/Appointment");
const { HttpError, isObjectId, isString, handleError } = require("../utils/http");
const { parseClinicDate } = require("../utils/time");
const { audit } = require("../utils/audit");

const TEXT_FIELDS = ["complaint", "diagnosis", "notes", "advice"];
const VITAL_FIELDS = ["bpSystolic", "bpDiastolic", "pulse", "temperatureC", "spo2", "weightKg", "heightCm"];
const RX_FIELDS = ["drug", "dose", "frequency", "duration", "instructions"];

const POPULATE_PATIENT = "name phone email dob gender bloodGroup allergies currentMedications";

function populateVisit(query) {
  return query.populate("patient", POPULATE_PATIENT).populate("doctor", "name specialization");
}

// Turns a vitals value from the form ("", null, "120", 120) into a number or undefined.
function toNumber(value, label) {
  if (value === "" || value === null || value === undefined) return undefined;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, `${label} must be a number`);
  return n;
}

function applyBody(visit, body, tz) {
  for (const f of TEXT_FIELDS) {
    if (body[f] === undefined) continue;
    if (!isString(body[f])) throw new HttpError(400, `Invalid ${f}`);
    visit[f] = body[f];
  }

  if (body.vitals !== undefined) {
    if (!body.vitals || typeof body.vitals !== "object") throw new HttpError(400, "Invalid vitals");
    for (const f of VITAL_FIELDS) {
      if (body.vitals[f] === undefined) continue;
      visit.vitals[f] = toNumber(body.vitals[f], f);
    }
  }

  if (body.prescriptions !== undefined) {
    if (!Array.isArray(body.prescriptions) || body.prescriptions.length > 30) {
      throw new HttpError(400, "A visit can have at most 30 medicines");
    }
    visit.prescriptions = body.prescriptions
      .filter((rx) => rx && isString(rx.drug) && rx.drug.trim())
      .map((rx) => {
        const clean = {};
        for (const f of RX_FIELDS) {
          if (rx[f] !== undefined && !isString(rx[f])) throw new HttpError(400, `Invalid ${f}`);
          clean[f] = rx[f];
        }
        return clean;
      });
  }

  if (body.followUpDate !== undefined) {
    if (body.followUpDate === null || body.followUpDate === "") {
      visit.followUpDate = undefined;
    } else {
      const d = parseClinicDate(body.followUpDate, tz);
      if (!d) throw new HttpError(400, "Invalid follow-up date");
      visit.followUpDate = d;
    }
  }
}

// POST /api/visits/start  { appointment }
// Opens the consultation record for an appointment (or returns the existing one).
async function startVisit(req, res) {
  try {
    const { appointment: appointmentId } = req.body || {};
    if (!isObjectId(appointmentId)) throw new HttpError(400, "A valid appointment is required");

    const appointment = await Appointment.findOne({ _id: appointmentId, clinic: req.clinicId });
    if (!appointment) throw new HttpError(404, "Appointment not found");
    if (appointment.status === "cancelled") throw new HttpError(400, "This appointment was cancelled");

    let visit = await Visit.findOne({ appointment: appointment._id, clinic: req.clinicId });
    let created = false;
    if (!visit) {
      visit = await Visit.create({
        clinic: req.clinicId,
        patient: appointment.patient,
        doctor: appointment.doctor,
        appointment: appointment._id,
        visitDate: appointment.scheduledAt,
      });
      created = true;
      audit(req, "create", "visit", visit._id, "Opened visit record");
    }

    res.status(created ? 201 : 200).json(await populateVisit(Visit.findById(visit._id)));
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/visits/:id
async function getVisit(req, res) {
  try {
    const visit = await populateVisit(Visit.findOne({ _id: req.params.id, clinic: req.clinicId }));
    if (!visit) throw new HttpError(404, "Visit not found");

    audit(req, "view", "visit", visit._id, "Viewed visit record");
    res.json(visit);
  } catch (err) {
    handleError(res, err);
  }
}

// PUT /api/visits/:id  { vitals, complaint, diagnosis, notes, prescriptions, advice, followUpDate, completeAppointment }
async function updateVisit(req, res) {
  try {
    const visit = await Visit.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!visit) throw new HttpError(404, "Visit not found");

    applyBody(visit, req.body || {}, req.clinic.timezone);
    await visit.save();

    // Finishing the consultation also closes the appointment
    if (req.body.completeAppointment === true && visit.appointment) {
      const appointment = await Appointment.findOne({ _id: visit.appointment, clinic: req.clinicId });
      if (appointment && ["scheduled", "confirmed", "no-show"].includes(appointment.status)) {
        appointment.status = "completed";
        appointment.completedAt = new Date();
        await appointment.save();
        audit(req, "status_change", "appointment", appointment._id, "Completed via visit record");
      }
    }

    audit(req, "update", "visit", visit._id, "Updated visit record");
    res.json(await populateVisit(Visit.findById(visit._id)));
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { startVisit, getVisit, updateVisit };
