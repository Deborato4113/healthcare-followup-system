const mongoose = require("mongoose");
const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Invoice = require("../models/Invoice");
const { notifyPatient } = require("../utils/notify");
const { HttpError, isObjectId, isString, escapeRegex, handleError } = require("../utils/http");
const { parseClinicDate, dayRange } = require("../utils/time");
const { formatDoctor } = require("../utils/text");
const { effectiveSlotMinutes } = require("../utils/schedule");
const { audit } = require("../utils/audit");
const { ACTIVE_STATUSES, assertBookable, findBookableDoctor, bookAppointment } = require("../utils/booking");
const { compose, formatWhen } = require("../utils/messages");
const { offerFreedSlot } = require("../utils/waitlist");
const { DateTime } = require("luxon");
const { parsePaging, pageInfo } = require("../utils/paginate");

const STATUSES = ["scheduled", "confirmed", "completed", "no-show", "cancelled"];

// Which status changes staff may make. completed/cancelled are final.
// A no-show can only be corrected to completed (e.g. the auto-flag was wrong).
const TRANSITIONS = {
  scheduled: ["confirmed", "completed", "no-show", "cancelled"],
  confirmed: ["scheduled", "completed", "no-show", "cancelled"],
  "no-show": ["completed"],
  completed: [],
  cancelled: [],
};

const PATIENT_FIELDS = "name phone email";
const DOCTOR_FIELDS = "name specialization";

function parseDuration(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (!Number.isInteger(value) || value < 5 || value > 240) {
    throw new HttpError(400, "Duration must be a whole number of minutes between 5 and 240");
  }
  return value;
}


// POST /api/appointments
// { everyDays: 1-365, times: 1-12 } = "also book this many more, spaced this many days apart"
function parseRepeat(value) {
  if (value === undefined || value === null) return null;
  const { everyDays, times } = value;
  if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 365 || !Number.isInteger(times) || times < 1 || times > 12) {
    throw new HttpError(400, "Repeat needs 'everyDays' (1-365) and 'times' (1-12)");
  }
  return { everyDays, times };
}

// POST /api/appointments  { patient, doctor, scheduledAt, reason?, durationMinutes?, repeat?: { everyDays, times } }
async function createAppointment(req, res) {
  try {
    const { patient, doctor, reason } = req.body || {};

    if (!isObjectId(patient)) throw new HttpError(400, "A valid patient is required");
    if (!isObjectId(doctor)) throw new HttpError(400, "A valid doctor is required");
    if (reason !== undefined && !isString(reason)) throw new HttpError(400, "Invalid reason");

    const scheduledAt = parseClinicDate(req.body.scheduledAt, req.clinic.timezone);
    if (!scheduledAt) throw new HttpError(400, "A valid date and time is required");

    const [patientDoc, doctorDoc] = await Promise.all([
      Patient.findOne({ _id: patient, clinic: req.clinicId }),
      findBookableDoctor(req.clinicId, doctor),
    ]);
    if (!patientDoc) throw new HttpError(404, "Patient not found");

    const duration = parseDuration(req.body.durationMinutes, effectiveSlotMinutes(doctorDoc, req.clinic));
    const repeat = parseRepeat(req.body.repeat);
    const series = repeat ? new mongoose.Types.ObjectId() : undefined;

    const appointment = await bookAppointment({
      clinic: req.clinic,
      patient: patientDoc,
      doctor: doctorDoc,
      start: scheduledAt,
      durationMinutes: duration,
      reason,
      series,
    });

    const doctorName = formatDoctor(doctorDoc.name);
    audit(req, "create", "appointment", appointment._id, `Booked ${patientDoc.name} with ${doctorName}`);

    // Repeating series (e.g. every 30 days, 5 more times): book what is free, report what is not.
    let seriesResult;
    if (repeat) {
      seriesResult = { created: 1, skipped: [] };
      for (let i = 1; i <= repeat.times; i++) {
        const start = DateTime.fromJSDate(scheduledAt, { zone: req.clinic.timezone })
          .plus({ days: repeat.everyDays * i })
          .toJSDate();
        try {
          await bookAppointment({
            clinic: req.clinic,
            patient: patientDoc,
            doctor: doctorDoc,
            start,
            durationMinutes: duration,
            reason,
            source: "recurring",
            series,
          });
          seriesResult.created += 1;
        } catch (err) {
          if (!(err instanceof HttpError)) throw err;
          seriesResult.skipped.push({ date: formatWhen(start, req.clinic, "en"), reason: err.message });
        }
      }
      audit(req, "create", "appointment", series, `Repeating series: ${seriesResult.created} booked, ${seriesResult.skipped.length} skipped`);
    }

    const populated = await Appointment.findById(appointment._id)
      .populate("patient", PATIENT_FIELDS)
      .populate("doctor", DOCTOR_FIELDS);

    res.status(201).json(seriesResult ? { ...populated.toObject(), seriesResult } : populated);
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/appointments?doctor=&patient=&status=&date=YYYY-MM-DD&from=YYYY-MM-DD&to=YYYY-MM-DD
async function getAppointments(req, res) {
  try {
    const { doctor, patient, status, date, from, to } = req.query;
    const tz = req.clinic.timezone;
    const filter = { clinic: req.clinicId };

    if (doctor !== undefined) {
      if (!isObjectId(doctor)) throw new HttpError(400, "Invalid doctor");
      filter.doctor = doctor;
    }
    if (patient !== undefined) {
      if (!isObjectId(patient)) throw new HttpError(400, "Invalid patient");
      filter.patient = patient;
    }
    if (status !== undefined) {
      if (!STATUSES.includes(status)) throw new HttpError(400, "Invalid status");
      filter.status = status;
    }
    if (date !== undefined) {
      const range = dayRange(date, tz);
      if (!range) throw new HttpError(400, "Invalid date");
      filter.scheduledAt = { $gte: range.start, $lte: range.end };
    }
    if (from !== undefined || to !== undefined) {
      filter.scheduledAt = filter.scheduledAt || {};
      if (from !== undefined) {
        const range = dayRange(from, tz);
        if (!range) throw new HttpError(400, "Invalid 'from' date");
        filter.scheduledAt.$gte = range.start;
      }
      if (to !== undefined) {
        const range = dayRange(to, tz);
        if (!range) throw new HttpError(400, "Invalid 'to' date");
        filter.scheduledAt.$lte = range.end;
      }
    }

    // Search by patient name or phone
    if (req.query.q !== undefined) {
      if (!isString(req.query.q) || req.query.q.length > 100) throw new HttpError(400, "Invalid search");
      const text = req.query.q.trim();
      if (text) {
        const rx = new RegExp(escapeRegex(text), "i");
        const matched = await Patient.find({ clinic: req.clinicId, $or: [{ name: rx }, { phone: rx }] }).select("_id").limit(300);
        filter.patient = filter.patient || { $in: matched.map((p) => p._id) };
      }
    }

    const paging = parsePaging(req.query, { defaultLimit: 25, maxLimit: 100 });
    if (paging.wanted) {
      const [items, total] = await Promise.all([
        Appointment.find(filter)
          .populate("patient", PATIENT_FIELDS)
          .populate("doctor", DOCTOR_FIELDS)
          .sort({ scheduledAt: req.query.order === "desc" ? -1 : 1 })
          .skip(paging.skip)
          .limit(paging.limit),
        Appointment.countDocuments(filter),
      ]);
      return res.json({ items, ...pageInfo(total, paging) });
    }

    const limit = Math.min(parseInt(req.query.limit, 10) || 300, 1000);

    const appointments = await Appointment.find(filter)
      .populate("patient", PATIENT_FIELDS)
      .populate("doctor", DOCTOR_FIELDS)
      .sort({ scheduledAt: 1 })
      .limit(limit);

    res.json(appointments);
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/appointments/today  (today in the clinic's timezone, regardless of server timezone)
async function getTodaysAppointments(req, res) {
  try {
    const { start, end } = dayRange(undefined, req.clinic.timezone);

    const appointments = await Appointment.find({ clinic: req.clinicId, scheduledAt: { $gte: start, $lte: end } })
      .populate("patient", PATIENT_FIELDS)
      .populate("doctor", DOCTOR_FIELDS)
      .sort({ scheduledAt: 1 });

    res.json(appointments);
  } catch (err) {
    handleError(res, err);
  }
}

// PATCH /api/appointments/:id/status  { status, cancelReason? }
async function updateAppointmentStatus(req, res) {
  try {
    const { status, cancelReason } = req.body || {};

    if (!STATUSES.includes(status)) throw new HttpError(400, "Invalid status value");
    if (cancelReason !== undefined && !isString(cancelReason)) throw new HttpError(400, "Invalid cancel reason");

    const appointment = await Appointment.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!appointment) throw new HttpError(404, "Appointment not found");

    if (appointment.status !== status) {
      if (!TRANSITIONS[appointment.status].includes(status)) {
        throw new HttpError(400, `Cannot change an appointment from "${appointment.status}" to "${status}"`);
      }

      const previous = appointment.status;
      appointment.status = status;
      if (status === "completed") appointment.completedAt = new Date();
      // Done, No-show and Attended can be undone for a short while (see undoStatusChange)
      appointment.statusUndo = UNDOABLE.includes(status) ? { from: previous, to: status, at: new Date() } : { from: null, to: null, at: null };
      if (status === "confirmed") appointment.confirmationResponse = "confirmed";
      if (status === "cancelled") {
        appointment.confirmationResponse = "cancelled";
        if (cancelReason) appointment.cancelReason = cancelReason.slice(0, 500);
      }
      await appointment.save();
      audit(req, "status_change", "appointment", appointment._id, `${previous} -> ${status}`);
      if (status === "cancelled") {
        offerFreedSlot(req.clinic, appointment.doctor, appointment.scheduledAt, appointment.durationMinutes);
      }
    }

    await appointment.populate([
      { path: "patient", select: PATIENT_FIELDS },
      { path: "doctor", select: DOCTOR_FIELDS },
    ]);

    res.json(appointment);
  } catch (err) {
    handleError(res, err);
  }
}

// How long after Done / No-show / Attended the change can still be taken back
const UNDO_WINDOW_MS = 2 * 60 * 1000;
const UNDOABLE = ["completed", "no-show"];

// POST /api/appointments/:id/undo
// Takes back the last Done / No-show / Attended tap, within two minutes. Refused once anything else has
// happened to the appointment (a bill made, a later change), so an undo never hides real work.
async function undoStatusChange(req, res) {
  try {
    const appointment = await Appointment.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!appointment) throw new HttpError(404, "Appointment not found");

    const undo = appointment.statusUndo || {};
    const fresh = undo.at && Date.now() - new Date(undo.at).getTime() <= UNDO_WINDOW_MS;
    if (!undo.to || undo.to !== appointment.status || !undo.from || !fresh) {
      throw new HttpError(409, "This change can no longer be undone");
    }
    if (undo.to === "completed") {
      const billed = await Invoice.countDocuments({ clinic: req.clinicId, appointment: appointment._id, status: { $ne: "void" } });
      if (billed) throw new HttpError(409, "A bill has been made for this appointment, so it stays completed");
    }

    const undone = appointment.status;
    appointment.status = undo.from;
    if (undone === "completed") appointment.completedAt = null;
    appointment.statusUndo = { from: null, to: null, at: null };
    await appointment.save();
    audit(req, "status_undone", "appointment", appointment._id, `${undone} -> ${undo.from}`);

    await appointment.populate([
      { path: "patient", select: PATIENT_FIELDS },
      { path: "doctor", select: DOCTOR_FIELDS },
    ]);
    res.json(appointment);
  } catch (err) {
    handleError(res, err);
  }
}

// PATCH /api/appointments/:id/arrival  { arrived: true | false }
// One tap at the front desk: the patient has come in (or undo that). Only for appointments that are still active.
async function setArrival(req, res) {
  try {
    const { arrived } = req.body || {};
    if (typeof arrived !== "boolean") throw new HttpError(400, "'arrived' must be true or false");

    const appointment = await Appointment.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!appointment) throw new HttpError(404, "Appointment not found");
    if (!ACTIVE_STATUSES.includes(appointment.status)) {
      throw new HttpError(400, `A ${appointment.status} appointment cannot be marked as arrived`);
    }

    const changed = arrived ? !appointment.arrivedAt : Boolean(appointment.arrivedAt);
    if (changed) {
      appointment.arrivedAt = arrived ? new Date() : null;
      await appointment.save();
      audit(req, arrived ? "arrived" : "arrival_undone", "appointment", appointment._id, "");
    }

    await appointment.populate([
      { path: "patient", select: PATIENT_FIELDS },
      { path: "doctor", select: DOCTOR_FIELDS },
    ]);
    res.json(appointment);
  } catch (err) {
    handleError(res, err);
  }
}

// A reminder can be sent by hand at most this often per appointment (stops double taps and spam)
const MANUAL_REMINDER_COOLDOWN_MS = 10 * 60 * 1000;

// POST /api/appointments/:id/remind
// Sends the usual reminder right now. The appointment is "claimed" first with a single atomic update, so two
// quick taps (or two staff members) send one message, not two.
async function sendReminderNow(req, res) {
  try {
    const now = new Date();
    const existing = await Appointment.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!existing) throw new HttpError(404, "Appointment not found");
    if (!ACTIVE_STATUSES.includes(existing.status)) {
      throw new HttpError(400, `A ${existing.status} appointment cannot be reminded`);
    }
    if (existing.scheduledAt < new Date(now.getTime() - 60 * 60 * 1000)) {
      throw new HttpError(400, "This appointment time has already passed");
    }

    const cutoff = new Date(now.getTime() - MANUAL_REMINDER_COOLDOWN_MS);
    const claimed = await Appointment.findOneAndUpdate(
      {
        _id: existing._id,
        clinic: req.clinicId,
        status: { $in: ACTIVE_STATUSES },
        $or: [{ manualReminderAt: null }, { manualReminderAt: { $exists: false } }, { manualReminderAt: { $lte: cutoff } }],
      },
      { $set: { manualReminderAt: now } },
      { new: true }
    )
      .populate("patient")
      .populate("doctor");
    if (!claimed) throw new HttpError(429, "A reminder was sent a moment ago. Please wait a few minutes before sending another.");

    const release = () => Appointment.updateOne({ _id: existing._id }, { $set: { manualReminderAt: existing.manualReminderAt || null } }).catch(() => {});

    if (!claimed.patient || !claimed.doctor) {
      await release();
      throw new HttpError(400, "This appointment has no patient or doctor");
    }
    if (claimed.patient.messagingOptOut) {
      await release();
      throw new HttpError(400, "This patient has asked not to receive messages");
    }

    const when = formatWhen(claimed.scheduledAt, req.clinic, claimed.patient.language);
    const doctorName = formatDoctor(claimed.doctor.name);
    const m = compose("reminder", claimed.patient, { clinic: req.clinic.name, doctor: doctorName, when });

    const result = await notifyPatient({
      patient: claimed.patient,
      type: "reminder_24h",
      ...m,
      templateParams: [claimed.patient.name, doctorName, when],
      appointmentId: claimed._id,
    });

    if (!result.success) {
      await release();
      throw new HttpError(502, `The reminder could not be sent: ${result.error || "unknown error"}`);
    }

    // The automatic reminder would only repeat this one
    await Appointment.updateOne({ _id: existing._id, reminder24hSentAt: null }, { $set: { reminder24hSentAt: now } });
    audit(req, "reminder_sent", "appointment", claimed._id, result.channel || "");
    res.json({ sent: true, channel: result.channel || null, at: now });
  } catch (err) {
    handleError(res, err);
  }
}

// PATCH /api/appointments/:id/reschedule  { scheduledAt, durationMinutes? }
// Moves a scheduled/confirmed appointment, re-checks the doctor's availability, resets the reminder
// and tells the patient.
async function rescheduleAppointment(req, res) {
  try {
    const appointment = await Appointment.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!appointment) throw new HttpError(404, "Appointment not found");
    if (!ACTIVE_STATUSES.includes(appointment.status)) {
      throw new HttpError(400, `A ${appointment.status} appointment cannot be rescheduled`);
    }

    const start = parseClinicDate(req.body?.scheduledAt, req.clinic.timezone);
    if (!start) throw new HttpError(400, "A valid date and time is required");

    const doctor = await findBookableDoctor(req.clinicId, appointment.doctor);
    const duration = parseDuration(
      req.body.durationMinutes,
      appointment.durationMinutes || effectiveSlotMinutes(doctor, req.clinic)
    );
    await assertBookable(req.clinic, doctor, start, duration, appointment._id);

    const previous = appointment.scheduledAt;
    appointment.rescheduledFrom = previous;
    appointment.rescheduleCount = (appointment.rescheduleCount || 0) + 1;
    appointment.scheduledAt = start;
    appointment.durationMinutes = duration;
    appointment.status = "scheduled";
    appointment.confirmationResponse = "pending";
    appointment.reminder24hSentAt = null;
    appointment.reminderAttempts = 0;
    await appointment.save();

    await appointment.populate([
      { path: "patient" },
      { path: "doctor", select: DOCTOR_FIELDS },
    ]);

    const doctorName = formatDoctor(appointment.doctor.name);
    const lang = appointment.patient.language;
    const m = compose("rescheduled", appointment.patient, {
      clinic: req.clinic.name,
      doctor: doctorName,
      when: formatWhen(start, req.clinic, lang),
      oldWhen: formatWhen(previous, req.clinic, lang),
    });
    notifyPatient({
      patient: appointment.patient,
      type: "rescheduled",
      ...m,
      appointmentId: appointment._id,
    }).catch((err) => console.error("Reschedule notification failed:", err.message));

    // The old time is now free: offer it to someone on the waiting list
    offerFreedSlot(req.clinic, appointment.doctor._id, previous, duration);

    audit(req, "reschedule", "appointment", appointment._id, `Moved to ${start.toISOString()}`);

    // Return the same shape as the other endpoints (limited patient fields)
    res.json(
      await Appointment.findById(appointment._id).populate("patient", PATIENT_FIELDS).populate("doctor", DOCTOR_FIELDS)
    );
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/appointments/analytics/no-show-rate?doctor=&from=YYYY-MM-DD&to=YYYY-MM-DD
//
// The no-show rate is measured against appointments that have actually been resolved
// (completed + no-show). Future, still-open or cancelled appointments say nothing about
// attendance, so counting them would understate the rate.
async function getNoShowAnalytics(req, res) {
  try {
    const { doctor, from, to } = req.query;
    const tz = req.clinic.timezone;
    const match = { clinic: new mongoose.Types.ObjectId(String(req.clinicId)) };

    if (doctor !== undefined) {
      if (!isObjectId(doctor)) throw new HttpError(400, "Invalid doctor");
      match.doctor = new mongoose.Types.ObjectId(doctor);
    }
    if (from !== undefined || to !== undefined) {
      match.scheduledAt = {};
      if (from !== undefined) {
        const range = dayRange(from, tz);
        if (!range) throw new HttpError(400, "Invalid 'from' date");
        match.scheduledAt.$gte = range.start;
      }
      if (to !== undefined) {
        const range = dayRange(to, tz);
        if (!range) throw new HttpError(400, "Invalid 'to' date");
        match.scheduledAt.$lte = range.end;
      }
    }

    const results = await Appointment.aggregate([
      { $match: match },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const summary = results.reduce((acc, r) => {
      acc[r._id] = r.count;
      return acc;
    }, {});

    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    const noShows = summary["no-show"] || 0;
    const resolved = (summary.completed || 0) + noShows;
    const noShowRate = resolved > 0 ? ((noShows / resolved) * 100).toFixed(1) : "0.0";

    res.json({ summary, total, resolved, noShowRatePercent: noShowRate });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  createAppointment,
  getAppointments,
  getTodaysAppointments,
  updateAppointmentStatus,
  undoStatusChange,
  setArrival,
  sendReminderNow,
  rescheduleAppointment,
  getNoShowAnalytics,
};
