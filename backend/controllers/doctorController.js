const bcrypt = require("bcryptjs");
const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const { HttpError, isString, isObjectId, handleError } = require("../utils/http");
const { MIN_PASSWORD_LENGTH, EMAIL_RE } = require("./authController");
const { audit } = require("../utils/audit");
const { parseClinicDate, dayRange, ymdInZone } = require("../utils/time");
const { validateWeeklyHours, effectiveHours, effectiveSlotMinutes, getDaySlots } = require("../utils/schedule");

const { ROLES } = require("../utils/permissions");
const SAFE_FIELDS = "-password -tokenVersion";

// GET /api/doctors
async function getDoctors(req, res) {
  try {
    const doctors = await Doctor.find({ clinic: req.clinicId, active: true }).select(SAFE_FIELDS).sort({ name: 1 });
    res.json(doctors);
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/doctors  (admin only - adds a doctor/staff member to this clinic)
async function createDoctor(req, res) {
  try {
    const { name, email, password, specialization, role } = req.body || {};

    if (!isString(name) || !name.trim()) throw new HttpError(400, "Name is required");
    if (!isString(email) || !EMAIL_RE.test(email.trim())) throw new HttpError(400, "A valid email is required");
    if (!isString(password) || password.length < MIN_PASSWORD_LENGTH) {
      throw new HttpError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    if (specialization !== undefined && !isString(specialization)) throw new HttpError(400, "Invalid specialization");
    if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, "Invalid role");

    if (await Doctor.findOne({ email: email.trim().toLowerCase() })) {
      throw new HttpError(409, "Email already registered");
    }

    const doctor = await Doctor.create({
      clinic: req.clinicId,
      name,
      email,
      password: await bcrypt.hash(password, 10),
      specialization,
      role: role || "doctor",
    });

    audit(req, "create", "doctor", doctor._id, `Added ${doctor.role} account`);

    res.status(201).json({
      _id: doctor._id,
      name: doctor.name,
      email: doctor.email,
      specialization: doctor.specialization,
      role: doctor.role,
    });
  } catch (err) {
    handleError(res, err);
  }
}

// PATCH /api/doctors/:id/deactivate  (admin only) - soft delete; keeps appointment history intact
async function deactivateDoctor(req, res) {
  try {
    if (String(req.user._id) === req.params.id) {
      throw new HttpError(400, "You cannot deactivate your own account");
    }

    const doctor = await Doctor.findOneAndUpdate(
      { _id: req.params.id, clinic: req.clinicId },
      { active: false },
      { new: true }
    ).select(SAFE_FIELDS);
    if (!doctor) throw new HttpError(404, "Doctor not found");

    audit(req, "deactivate", "doctor", doctor._id, "Deactivated account");
    res.json(doctor);
  } catch (err) {
    handleError(res, err);
  }
}

// A doctor may edit their own schedule; admins may edit anyone's.
function assertCanEditSchedule(req) {
  if (req.user.role !== "admin" && String(req.user._id) !== req.params.id) {
    throw new HttpError(403, "Forbidden: you can only edit your own schedule");
  }
}

async function findClinicDoctor(req) {
  const doctor = await Doctor.findOne({ _id: req.params.id, clinic: req.clinicId, active: true });
  if (!doctor) throw new HttpError(404, "Doctor not found");
  return doctor;
}

// PUT /api/doctors/:id/schedule  { weeklyHours: [...], slotMinutes: number|null }
// An empty weeklyHours list means "follow the clinic's working hours".
async function updateSchedule(req, res) {
  try {
    assertCanEditSchedule(req);
    const doctor = await findClinicDoctor(req);
    const { weeklyHours, slotMinutes } = req.body || {};

    if (weeklyHours !== undefined) {
      const { value, error } = validateWeeklyHours(weeklyHours);
      if (error) throw new HttpError(400, error);
      doctor.weeklyHours = value;
    }
    if (slotMinutes !== undefined) {
      if (slotMinutes !== null && (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 120)) {
        throw new HttpError(400, "Slot length must be between 5 and 120 minutes");
      }
      doctor.slotMinutes = slotMinutes;
    }

    await doctor.save();
    audit(req, "update", "doctor", doctor._id, "Updated working schedule");
    res.json(doctor.toObject({ transform: (d, ret) => { delete ret.password; return ret; } }));
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/doctors/:id/time-off  { from, to, reason }   (dates in the clinic's timezone)
async function addTimeOff(req, res) {
  try {
    assertCanEditSchedule(req);
    const doctor = await findClinicDoctor(req);
    const { reason } = req.body || {};
    const from = parseClinicDate(req.body?.from, req.clinic.timezone);
    const to = parseClinicDate(req.body?.to, req.clinic.timezone);

    if (!from || !to) throw new HttpError(400, "Valid 'from' and 'to' dates are required");
    if (reason !== undefined && !isString(reason)) throw new HttpError(400, "Invalid reason");

    // A date-only "to" means the whole day
    const end = /^\d{4}-\d{2}-\d{2}$/.test(req.body.to) ? dayRange(req.body.to, req.clinic.timezone).end : to;
    if (end <= from) throw new HttpError(400, "'to' must be after 'from'");
    if (doctor.timeOff.length >= 200) throw new HttpError(400, "Too many time-off entries; remove old ones first");

    doctor.timeOff.push({ from, to: end, reason: reason ? reason.slice(0, 200) : undefined });
    await doctor.save();

    // Tell staff how many existing bookings fall inside the new block so they can reschedule them
    const conflicts = await Appointment.countDocuments({
      clinic: req.clinicId,
      doctor: doctor._id,
      status: { $in: ["scheduled", "confirmed"] },
      scheduledAt: { $gte: from, $lt: end },
    });

    audit(req, "create", "time_off", doctor._id, "Added time off");
    res.status(201).json({ timeOff: doctor.timeOff, conflictingAppointments: conflicts });
  } catch (err) {
    handleError(res, err);
  }
}

// DELETE /api/doctors/:id/time-off/:offId
async function removeTimeOff(req, res) {
  try {
    assertCanEditSchedule(req);
    const doctor = await findClinicDoctor(req);
    if (!isObjectId(req.params.offId)) throw new HttpError(400, "Invalid id");

    const entry = doctor.timeOff.id(req.params.offId);
    if (!entry) throw new HttpError(404, "Time-off entry not found");
    entry.deleteOne();
    await doctor.save();

    audit(req, "delete", "time_off", doctor._id, "Removed time off");
    res.json({ timeOff: doctor.timeOff });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/doctors/:id/availability?date=YYYY-MM-DD
// Slots for that day in the clinic's timezone, each flagged available or not (and why).
async function getAvailability(req, res) {
  try {
    const doctor = await findClinicDoctor(req);
    const tz = req.clinic.timezone;
    const range = dayRange(req.query.date, tz);
    if (!range) throw new HttpError(400, "A valid date (YYYY-MM-DD) is required");

    const slotMinutes = effectiveSlotMinutes(doctor, req.clinic);
    const booked = (
      await Appointment.find({
        clinic: req.clinicId,
        doctor: doctor._id,
        status: { $in: ["scheduled", "confirmed"] },
        scheduledAt: { $gte: new Date(range.start.getTime() - 12 * 3600e3), $lte: range.end },
      }).select("scheduledAt durationMinutes")
    ).map((a) => ({
      start: a.scheduledAt,
      end: new Date(a.scheduledAt.getTime() + (a.durationMinutes || slotMinutes) * 60000),
    }));

    const ymd =
      typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : ymdInZone(range.start, tz);

    const slots = getDaySlots({
      ymd,
      tz,
      hours: effectiveHours(doctor, req.clinic),
      slotMinutes,
      timeOff: doctor.timeOff.map((t) => ({ from: t.from, to: t.to })),
      booked,
    });

    res.json({ date: ymd, timezone: tz, slotMinutes, slots });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  getDoctors,
  createDoctor,
  deactivateDoctor,
  updateSchedule,
  addTimeOff,
  removeTimeOff,
  getAvailability,
};
