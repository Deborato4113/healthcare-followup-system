const Waitlist = require("../models/Waitlist");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const { HttpError, isObjectId, isString, handleError } = require("../utils/http");
const { ymdInZone } = require("../utils/time");
const { audit } = require("../utils/audit");
const { DateTime } = require("luxon");

const STATUSES = ["waiting", "offered", "booked", "cancelled", "expired"];
const validDate = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && DateTime.fromISO(d).isValid;

// GET /api/waitlist?status=waiting|offered|booked|cancelled|expired   (default: waiting + offered)
async function getWaitlist(req, res) {
  try {
    const { status } = req.query;
    const filter = { clinic: req.clinicId };
    if (status !== undefined) {
      if (!STATUSES.includes(status)) throw new HttpError(400, "Invalid status");
      filter.status = status;
    } else {
      filter.status = { $in: ["waiting", "offered"] };
    }

    const items = await Waitlist.find(filter)
      .populate("patient", "name phone email language messagingOptOut")
      .populate("doctor", "name specialization")
      .sort({ createdAt: 1 })
      .limit(300);
    res.json(items);
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/waitlist  { patient, doctor?, from, to, note? }   (dates are clinic-local YYYY-MM-DD)
async function addToWaitlist(req, res) {
  try {
    const { patient, doctor, from, to, note } = req.body || {};
    if (!isObjectId(patient)) throw new HttpError(400, "A valid patient is required");
    if (doctor && !isObjectId(doctor)) throw new HttpError(400, "Invalid doctor");
    if (!validDate(from) || !validDate(to)) throw new HttpError(400, "Valid from and to dates are required");
    if (to < from) throw new HttpError(400, "The end date must not be before the start date");
    if (to < ymdInZone(new Date(), req.clinic.timezone)) throw new HttpError(400, "The end date is in the past");
    if (note !== undefined && (!isString(note) || note.length > 300)) throw new HttpError(400, "Invalid note");

    const [patientDoc, doctorDoc] = await Promise.all([
      Patient.findOne({ _id: patient, clinic: req.clinicId }),
      doctor ? Doctor.findOne({ _id: doctor, clinic: req.clinicId, active: true }) : null,
    ]);
    if (!patientDoc) throw new HttpError(404, "Patient not found");
    if (doctor && !doctorDoc) throw new HttpError(404, "Doctor not found");

    const entry = await Waitlist.create({
      clinic: req.clinicId,
      patient,
      doctor: doctorDoc ? doctorDoc._id : null,
      fromDate: from,
      toDate: to,
      note,
      source: "staff",
    });
    audit(req, "create", "waitlist", entry._id, `Added ${patientDoc.name} to the waiting list`);
    res.status(201).json(entry);
  } catch (err) {
    handleError(res, err);
  }
}

// PATCH /api/waitlist/:id  { status: "cancelled" | "booked" }
async function updateWaitlistEntry(req, res) {
  try {
    const { status } = req.body || {};
    if (!["cancelled", "booked"].includes(status)) throw new HttpError(400, "Status must be 'cancelled' or 'booked'");

    const entry = await Waitlist.findOneAndUpdate(
      { _id: req.params.id, clinic: req.clinicId, status: { $in: ["waiting", "offered"] } },
      { $set: { status }, $unset: { offer: 1 } },
      { new: true }
    );
    if (!entry) throw new HttpError(404, "Entry not found or already closed");
    audit(req, "update", "waitlist", entry._id, `Waiting list entry marked ${status}`);
    res.json(entry);
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { getWaitlist, addToWaitlist, updateWaitlistEntry };
