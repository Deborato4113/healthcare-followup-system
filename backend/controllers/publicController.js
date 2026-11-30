// Endpoints used WITHOUT signing in: the public booking page, the patient feedback link and the
// email unsubscribe link. Everything here is rate limited (see routes/publicRoutes.js) and returns
// only the minimum a visitor needs: never patient records, never other people's appointments.

const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const { BOOKABLE_ROLES } = require("../utils/permissions");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Waitlist = require("../models/Waitlist");
const Feedback = require("../models/Feedback");
const { HttpError, isObjectId, isString, handleError } = require("../utils/http");
const { normalizePhone, E164_RE, formatDoctor } = require("../utils/text");
const { parseClinicDate, ymdInZone, DAY_MS } = require("../utils/time");
const { effectiveSlotMinutes } = require("../utils/schedule");
const { notifyStaff, FRONT_DESK } = require("../utils/inbox");
const { bookAppointment, findBookableDoctor, getAvailabilityFor } = require("../utils/booking");
const { formatWhen, normalizeLang } = require("../utils/messages");
const { DateTime } = require("luxon");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[a-f0-9]{16,64}$/;
const MAX_ACTIVE_PUBLIC_BOOKINGS = 3; // per phone number, so one visitor cannot block a doctor's whole day
const MAX_ACTIVE_WAITLIST_ENTRIES = 3;

async function loadClinic(slug) {
  if (!isString(slug) || !/^[a-z0-9-]{3,40}$/.test(slug)) throw new HttpError(404, "Booking page not found");
  const clinic = await Clinic.findOne({ slug, active: true });
  if (!clinic || !clinic.publicBooking?.enabled) throw new HttpError(404, "Booking page not found");
  return clinic;
}

// GET /api/public/clinics/:slug
async function getClinicPage(req, res) {
  try {
    const clinic = await loadClinic(req.params.slug);
    const doctors = await Doctor.find({ clinic: clinic._id, active: true, role: { $in: BOOKABLE_ROLES } })
      .select("name specialization")
      .sort({ name: 1 });

    res.json({
      name: clinic.name,
      address: clinic.address,
      phone: clinic.phone,
      timezone: clinic.timezone,
      defaultLanguage: clinic.settings.defaultLanguage || "en",
      defaultCountryCode: clinic.defaultCountryCode,
      notice: clinic.publicBooking.notice || "",
      maxDaysAhead: clinic.publicBooking.maxDaysAhead,
      minNoticeHours: clinic.publicBooking.minNoticeHours,
      today: ymdInZone(new Date(), clinic.timezone),
      doctors: doctors.map((d) => ({ _id: d._id, name: d.name, specialization: d.specialization })),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// Earliest and latest moments a visitor may book
function bookingWindow(clinic) {
  const now = Date.now();
  return {
    earliest: new Date(now + clinic.publicBooking.minNoticeHours * 3600e3),
    latest: new Date(now + clinic.publicBooking.maxDaysAhead * DAY_MS),
  };
}

// GET /api/public/clinics/:slug/availability?doctor=&date=YYYY-MM-DD
async function getPublicAvailability(req, res) {
  try {
    const clinic = await loadClinic(req.params.slug);
    if (!isObjectId(req.query.doctor)) throw new HttpError(400, "A valid doctor is required");
    const doctor = await findBookableDoctor(clinic._id, req.query.doctor);

    const result = await getAvailabilityFor(clinic, doctor, req.query.date);
    const { earliest, latest } = bookingWindow(clinic);

    // Hide how the slot is taken: visitors only see free / not free
    res.json({
      date: result.date,
      timezone: result.timezone,
      slotMinutes: result.slotMinutes,
      slots: result.slots.map((s) => ({
        start: s.start,
        available: s.available && new Date(s.start) >= earliest && new Date(s.start) <= latest,
      })),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// Validates the visitor's details and finds or creates their patient record.
// An existing patient (same phone) is reused and NOT modified, so a stranger can never change
// someone else's details; opted-out patients stay opted out.
async function resolvePatient(clinic, body) {
  const { name, email, consent } = body;
  if (!isString(name) || name.trim().length < 2 || name.length > 120) throw new HttpError(400, "Please enter your full name");
  if (!isString(email) || !EMAIL_RE.test(email.trim())) throw new HttpError(400, "Please enter a valid email address");
  if (!isString(body.phone)) throw new HttpError(400, "Please enter your phone number");
  const phone = normalizePhone(body.phone, clinic.defaultCountryCode);
  if (!E164_RE.test(phone)) throw new HttpError(400, "Please enter a valid phone number, including the country code if it is not local");
  if (consent !== true) throw new HttpError(400, "Please agree to receive appointment messages");

  let patient = await Patient.findOne({ clinic: clinic._id, phone });
  if (!patient) {
    const channel = ["whatsapp", "sms", "email"].includes(body.channel) ? body.channel : "email";
    const language = normalizeLang(body.language || clinic.settings.defaultLanguage);
    patient = await Patient.create({
      clinic: clinic._id,
      name: name.trim(),
      phone,
      email: email.trim(),
      preferredChannel: channel,
      language,
      consentGivenAt: new Date(),
    });
  }
  return patient;
}

// POST /api/public/clinics/:slug/book
async function publicBook(req, res) {
  try {
    const clinic = await loadClinic(req.params.slug);
    const body = req.body || {};

    // Honeypot: real visitors never see or fill this field. Pretend it worked.
    if (body.website) return res.status(201).json({ message: "Your appointment is booked." });

    if (!isObjectId(body.doctor)) throw new HttpError(400, "Please choose a doctor");
    if (body.reason !== undefined && (!isString(body.reason) || body.reason.length > 500)) {
      throw new HttpError(400, "The reason is too long");
    }

    const start = parseClinicDate(body.scheduledAt, clinic.timezone);
    if (!start) throw new HttpError(400, "Please choose a time");
    const { earliest, latest } = bookingWindow(clinic);
    if (start < earliest) {
      throw new HttpError(400, `Online bookings need at least ${clinic.publicBooking.minNoticeHours} hour(s) notice. Please call the clinic.`);
    }
    if (start > latest) throw new HttpError(400, `Bookings open up to ${clinic.publicBooking.maxDaysAhead} days ahead`);

    const doctor = await findBookableDoctor(clinic._id, body.doctor);
    const patient = await resolvePatient(clinic, body);

    const active = await Appointment.countDocuments({
      clinic: clinic._id,
      patient: patient._id,
      source: "public",
      status: { $in: ["scheduled", "confirmed"] },
      scheduledAt: { $gte: new Date() },
    });
    if (active >= MAX_ACTIVE_PUBLIC_BOOKINGS) {
      throw new HttpError(429, "There are already several upcoming online bookings for this number. Please call the clinic.");
    }

    const appointment = await bookAppointment({
      clinic,
      patient,
      doctor,
      start,
      durationMinutes: effectiveSlotMinutes(doctor, clinic),
      reason: body.reason,
      source: "public",
    });

    await notifyStaff(clinic._id, {
      type: "booking",
      title: `New online booking: ${patient.name}`,
      body: `${formatWhen(appointment.scheduledAt, clinic, "en")} with ${formatDoctor(doctor.name)}`,
      link: "/appointments",
      roles: FRONT_DESK,
    });

    res.status(201).json({
      message: "Your appointment is booked.",
      appointment: {
        when: formatWhen(appointment.scheduledAt, clinic, patient.language),
        doctor: formatDoctor(doctor.name),
        clinic: clinic.name,
      },
    });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/public/clinics/:slug/waitlist  { doctor?, from, to, name, phone, email, consent, note? }
async function publicJoinWaitlist(req, res) {
  try {
    const clinic = await loadClinic(req.params.slug);
    const body = req.body || {};
    if (body.website) return res.status(201).json({ message: "You are on the waiting list." });

    const today = ymdInZone(new Date(), clinic.timezone);
    const from = String(body.from || "");
    const to = String(body.to || "");
    const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && DateTime.fromISO(d).isValid;
    if (!validDate(from) || !validDate(to)) throw new HttpError(400, "Please choose the dates you can come");
    if (to < from || to < today) throw new HttpError(400, "The end date must not be before the start date");
    const maxTo = DateTime.fromISO(today).plus({ days: clinic.publicBooking.maxDaysAhead }).toISODate();
    if (from > maxTo) throw new HttpError(400, `Dates open up to ${clinic.publicBooking.maxDaysAhead} days ahead`);

    let doctorId = null;
    if (body.doctor) {
      if (!isObjectId(body.doctor)) throw new HttpError(400, "Invalid doctor");
      doctorId = (await findBookableDoctor(clinic._id, body.doctor))._id;
    }
    if (body.note !== undefined && (!isString(body.note) || body.note.length > 300)) throw new HttpError(400, "The note is too long");

    const patient = await resolvePatient(clinic, body);
    const active = await Waitlist.countDocuments({ clinic: clinic._id, patient: patient._id, status: { $in: ["waiting", "offered"] } });
    if (active >= MAX_ACTIVE_WAITLIST_ENTRIES) throw new HttpError(429, "You are already on the waiting list. Please call the clinic.");

    await Waitlist.create({
      clinic: clinic._id,
      patient: patient._id,
      doctor: doctorId,
      fromDate: from < today ? today : from,
      toDate: to,
      note: body.note,
      source: "public",
    });
    res.status(201).json({ message: "You are on the waiting list. We will message you if a slot opens up." });
  } catch (err) {
    handleError(res, err);
  }
}

// ---- Feedback ------------------------------------------------------------------------

async function findFeedbackTarget(token) {
  if (!isString(token) || !TOKEN_RE.test(token)) throw new HttpError(404, "This feedback link is not valid");
  const appointment = await Appointment.findOne({ feedbackToken: token, status: "completed" })
    .populate("doctor", "name")
    .populate("patient", "name language");
  if (!appointment) throw new HttpError(404, "This feedback link is not valid");
  const clinic = await Clinic.findById(appointment.clinic);
  if (!clinic) throw new HttpError(404, "This feedback link is not valid");
  return { appointment, clinic };
}

// GET /api/public/feedback/:token
async function getFeedbackForm(req, res) {
  try {
    const { appointment, clinic } = await findFeedbackTarget(req.params.token);
    const done = await Feedback.exists({ appointment: appointment._id });
    res.json({
      clinic: clinic.name,
      doctor: formatDoctor(appointment.doctor?.name),
      patientName: appointment.patient?.name,
      language: appointment.patient?.language || "en",
      date: formatWhen(appointment.scheduledAt, clinic, appointment.patient?.language),
      alreadySubmitted: Boolean(done),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/public/feedback/:token  { rating: 1-5, comment? }
async function submitFeedback(req, res) {
  try {
    const { appointment, clinic } = await findFeedbackTarget(req.params.token);
    const { rating, comment } = req.body || {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "Please choose a rating from 1 to 5");
    if (comment !== undefined && (!isString(comment) || comment.length > 1000)) throw new HttpError(400, "The comment is too long");

    try {
      await Feedback.create({
        clinic: clinic._id,
        appointment: appointment._id,
        patient: appointment.patient._id,
        doctor: appointment.doctor._id,
        rating,
        comment: comment ? comment.trim() : undefined,
      });
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, "Thank you, your feedback was already received");
      throw err;
    }
    if (rating <= 2) {
      await notifyStaff(clinic._id, {
        type: "feedback",
        title: `Low rating (${rating}/5) from ${appointment.patient.name}`,
        body: comment ? String(comment).slice(0, 200) : `Visit with ${formatDoctor(appointment.doctor.name)}`,
        link: "/analytics",
        roles: ["admin", "receptionist", "staff"],
      });
    }
    res.status(201).json({ message: "Thank you for your feedback!" });
  } catch (err) {
    handleError(res, err);
  }
}

// ---- Unsubscribe ---------------------------------------------------------------------

async function findPatientByToken(token) {
  if (!isString(token) || !TOKEN_RE.test(token)) throw new HttpError(404, "This link is not valid");
  const patient = await Patient.findOne({ unsubscribeToken: token });
  if (!patient) throw new HttpError(404, "This link is not valid");
  return patient;
}

// GET /api/public/unsubscribe/:token
async function getUnsubscribe(req, res) {
  try {
    const patient = await findPatientByToken(req.params.token);
    const clinic = await Clinic.findById(patient.clinic);
    res.json({ clinic: clinic?.name || "the clinic", unsubscribed: Boolean(patient.messagingOptOut), language: patient.language || "en" });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/public/unsubscribe/:token
async function postUnsubscribe(req, res) {
  try {
    const patient = await findPatientByToken(req.params.token);
    if (!patient.messagingOptOut) {
      patient.messagingOptOut = true;
      patient.optedOutAt = new Date();
      patient.optedOutVia = "link";
      await patient.save();
    }
    res.json({ message: "You have been unsubscribed." });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  getClinicPage,
  getPublicAvailability,
  publicBook,
  publicJoinWaitlist,
  getFeedbackForm,
  submitFeedback,
  getUnsubscribe,
  postUnsubscribe,
};
