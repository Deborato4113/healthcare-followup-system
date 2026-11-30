const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Visit = require("../models/Visit");
const MessageLog = require("../models/MessageLog");
const { HttpError, pick, escapeRegex, isString, cleanStringList, handleError } = require("../utils/http");
const { normalizePhone } = require("../utils/text");
const { audit } = require("../utils/audit");
const { parsePaging, pageInfo } = require("../utils/paginate");

const PATIENT_FIELDS = [
  "name",
  "phone",
  "email",
  "dob",
  "gender",
  "bloodGroup",
  "allergies",
  "currentMedications",
  "notes",
  "preferredChannel",
  "language",
];

// Cleans user input into the fields we store, scoped to the signed-in clinic.
function buildPatientData(req) {
  const data = pick(req.body, PATIENT_FIELDS);

  if (data.phone !== undefined) {
    if (!isString(data.phone)) throw new HttpError(400, "Invalid phone number");
    data.phone = normalizePhone(data.phone, req.clinic.defaultCountryCode);
  }
  if (data.allergies !== undefined) data.allergies = cleanStringList(data.allergies, { label: "Allergies" });
  if (data.currentMedications !== undefined) {
    data.currentMedications = cleanStringList(data.currentMedications, { label: "Medications" });
  }
  for (const key of ["name", "email", "notes", "gender", "bloodGroup", "preferredChannel", "language"]) {
    if (data[key] !== undefined && !isString(data[key])) throw new HttpError(400, `Invalid ${key}`);
  }
  if (data.language !== undefined && !["en", "hi"].includes(data.language)) throw new HttpError(400, "Unsupported language");

  // Staff can record that a patient asked not to be messaged (or wants messages again)
  if (req.body.messagingOptOut !== undefined) {
    if (typeof req.body.messagingOptOut !== "boolean") throw new HttpError(400, "Invalid messagingOptOut");
    data.messagingOptOut = req.body.messagingOptOut;
    data.optedOutAt = req.body.messagingOptOut ? new Date() : null;
    data.optedOutVia = req.body.messagingOptOut ? "staff" : null;
  }
  return data;
}

// POST /api/patients
async function createPatient(req, res) {
  try {
    const data = buildPatientData(req);
    if (!data.language) data.language = req.clinic.settings.defaultLanguage || "en";
    const patient = await Patient.create({ ...data, clinic: req.clinicId });
    audit(req, "create", "patient", patient._id, `Added patient ${patient.name}`);
    res.status(201).json(patient);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A patient with this phone number already exists" });
    }
    handleError(res, err);
  }
}

// Accountants need names and contact details to bill, but not clinical information
const CLINICAL_FIELDS = ["allergies", "currentMedications", "notes", "bloodGroup", "dob"];
function forRole(patient, role) {
  if (role !== "accountant") return patient;
  const o = patient.toObject ? patient.toObject() : { ...patient };
  for (const key of CLINICAL_FIELDS) delete o[key];
  return o;
}

// GET /api/patients?search=&sort=recent|name&optedOut=1&limit=      -> a plain list (as before)
// GET /api/patients?page=1&limit=25&search=...                      -> { items, total, page, pages, limit }
async function getPatients(req, res) {
  try {
    const { search } = req.query;
    const paging = parsePaging(req.query, { defaultLimit: 25, maxLimit: 100 });

    const filter = { clinic: req.clinicId };
    if (isString(search) && search.trim()) {
      // Escape user input so it is matched literally, never as a regex
      const rx = new RegExp(escapeRegex(search.trim().slice(0, 100)), "i");
      filter.$or = [{ name: rx }, { phone: rx }, { email: rx }];
    }
    if (req.query.optedOut === "1") filter.messagingOptOut = true;
    const sort = req.query.sort === "name" ? { name: 1 } : { createdAt: -1 };

    if (!paging.wanted) {
      const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
      const patients = await Patient.find(filter).sort(sort).limit(limit);
      return res.json(patients.map((p) => forRole(p, req.user.role)));
    }

    const [patients, total] = await Promise.all([
      Patient.find(filter).sort(sort).skip(paging.skip).limit(paging.limit),
      Patient.countDocuments(filter),
    ]);
    res.json({ items: patients.map((p) => forRole(p, req.user.role)), ...pageInfo(total, paging) });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/patients/:id
async function getPatientById(req, res) {
  try {
    const patient = await Patient.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!patient) throw new HttpError(404, "Patient not found");
    res.json(forRole(patient, req.user.role));
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/patients/:id/profile
// Everything about one patient: details, visit history, message history and attendance stats.
// Clinical visit notes are only included for admins and doctors.
async function getPatientProfile(req, res) {
  try {
    const patient = await Patient.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!patient) throw new HttpError(404, "Patient not found");

    const canSeeClinical = ["admin", "doctor"].includes(req.user.role);

    const [appointments, visits, messages] = await Promise.all([
      Appointment.find({ patient: patient._id, clinic: req.clinicId })
        .populate("doctor", "name specialization")
        .sort({ scheduledAt: -1 })
        .limit(100),
      canSeeClinical
        ? Visit.find({ patient: patient._id, clinic: req.clinicId })
            .populate("doctor", "name")
            .sort({ visitDate: -1 })
            .limit(50)
        : [],
      MessageLog.find({ patient: patient._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .select("type channel status content errorMessage createdAt deliveredAt readAt"),
    ]);

    const counts = appointments.reduce((acc, a) => {
      acc[a.status] = (acc[a.status] || 0) + 1;
      return acc;
    }, {});
    const resolved = (counts.completed || 0) + (counts["no-show"] || 0);

    audit(req, "view", "patient", patient._id, `Viewed profile of ${patient.name}`);

    // Accountants see who the patient is (for billing), not appointments, reasons or message history
    const billingOnly = req.user.role === "accountant";
    res.json({
      patient: forRole(patient, req.user.role),
      appointments: billingOnly ? [] : appointments,
      visits,
      messages: billingOnly ? [] : messages,
      canSeeClinical,
      stats: {
        total: appointments.length,
        completed: counts.completed || 0,
        noShows: counts["no-show"] || 0,
        cancelled: counts.cancelled || 0,
        noShowRatePercent: resolved > 0 ? (((counts["no-show"] || 0) / resolved) * 100).toFixed(1) : "0.0",
      },
    });
  } catch (err) {
    handleError(res, err);
  }
}

// PUT /api/patients/:id
async function updatePatient(req, res) {
  try {
    const patient = await Patient.findOneAndUpdate(
      { _id: req.params.id, clinic: req.clinicId },
      buildPatientData(req),
      { new: true, runValidators: true }
    );
    if (!patient) throw new HttpError(404, "Patient not found");
    audit(req, "update", "patient", patient._id, `Updated patient ${patient.name}`);
    res.json(patient);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A patient with this phone number already exists" });
    }
    handleError(res, err);
  }
}

// DELETE /api/patients/:id  (admin only)
async function deletePatient(req, res) {
  try {
    // Appointments and visits reference the patient; deleting would leave orphans
    const [hasAppointments, hasVisits] = await Promise.all([
      Appointment.exists({ patient: req.params.id, clinic: req.clinicId }),
      Visit.exists({ patient: req.params.id, clinic: req.clinicId }),
    ]);
    if (hasAppointments || hasVisits) {
      throw new HttpError(409, "This patient has appointments or visit records and cannot be deleted");
    }

    const patient = await Patient.findOneAndDelete({ _id: req.params.id, clinic: req.clinicId });
    if (!patient) throw new HttpError(404, "Patient not found");

    audit(req, "delete", "patient", patient._id, `Deleted patient ${patient.name}`);
    res.json({ message: "Patient deleted" });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  createPatient,
  getPatients,
  getPatientById,
  getPatientProfile,
  updatePatient,
  deletePatient,
};
