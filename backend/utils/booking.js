// Booking logic shared by staff booking, the public booking page, the waitlist and recurring series.

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const { HttpError } = require("./http");
const { isBookable } = require("./permissions");
const { effectiveHours, effectiveSlotMinutes, checkBookable, getDaySlots } = require("./schedule");
const { dayRange } = require("./time");
const { notifyPatient, frontendUrl } = require("./notify");
const { compose, formatWhen } = require("./messages");
const { formatDoctor } = require("./text");

const ACTIVE_STATUSES = ["scheduled", "confirmed"];

// Throws an HttpError if the doctor cannot take an appointment at `start`.
// `excludeId` is an appointment being moved (it must not clash with itself).
async function assertBookable(clinic, doctor, start, durationMinutes, excludeId, { graceMs } = {}) {
  const slotMinutes = effectiveSlotMinutes(doctor, clinic);
  const pad = 12 * 60 * 60 * 1000;

  const nearby = await Appointment.find({
    clinic: clinic._id,
    doctor: doctor._id,
    status: { $in: ACTIVE_STATUSES },
    scheduledAt: { $gt: new Date(start.getTime() - pad), $lt: new Date(start.getTime() + pad) },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select("scheduledAt durationMinutes");

  const result = checkBookable({
    start,
    durationMinutes,
    tz: clinic.timezone,
    hours: effectiveHours(doctor, clinic),
    timeOff: doctor.timeOff.map((t) => ({ from: t.from, to: t.to })),
    booked: nearby.map((a) => ({
      start: a.scheduledAt,
      end: new Date(a.scheduledAt.getTime() + (a.durationMinutes || slotMinutes) * 60000),
    })),
    ...(graceMs !== undefined ? { graceMs } : {}),
  });
  if (!result.ok) throw new HttpError(result.status, result.message);
}

async function findBookableDoctor(clinicId, doctorId) {
  const doctor = await Doctor.findOne({ _id: doctorId, clinic: clinicId, active: true });
  if (!doctor) throw new HttpError(404, "Doctor not found or inactive");
  if (!isBookable(doctor)) throw new HttpError(400, "Appointments can only be booked with a doctor");
  return doctor;
}

// Public link to the clinic's booking page, or "" when public booking is off.
function bookingLink(clinic) {
  return clinic.slug && clinic.publicBooking?.enabled ? `${frontendUrl()}/book/${clinic.slug}` : "";
}

// Sends the "your appointment is booked" message (fire and forget; failures are only logged).
function sendBookingConfirmation({ clinic, patient, doctor, appointment }) {
  const m = compose("booking", patient, {
    clinic: clinic.name,
    doctor: formatDoctor(doctor.name),
    when: formatWhen(appointment.scheduledAt, clinic, patient.language),
  });
  return notifyPatient({
    patient,
    type: "booking_confirmation",
    ...m,
    templateParams: [patient.name, formatDoctor(doctor.name), formatWhen(appointment.scheduledAt, clinic, patient.language)],
    appointmentId: appointment._id,
  }).catch((err) => console.error("Booking confirmation failed:", err.message));
}

// Checks the slot, creates the appointment and sends the confirmation.
async function bookAppointment({ clinic, patient, doctor, start, durationMinutes, reason, source = "staff", series, graceMs }) {
  await assertBookable(clinic, doctor, start, durationMinutes, undefined, { graceMs });
  const appointment = await Appointment.create({
    clinic: clinic._id,
    patient: patient._id,
    doctor: doctor._id,
    scheduledAt: start,
    durationMinutes,
    reason: reason ? String(reason).slice(0, 500) : undefined,
    source,
    ...(series ? { series } : {}),
  });
  sendBookingConfirmation({ clinic, patient, doctor, appointment });
  return appointment;
}

// Slots of one doctor on one clinic-local day ("YYYY-MM-DD"), each flagged available or not.
async function getAvailabilityFor(clinic, doctor, ymd) {
  const range = dayRange(ymd, clinic.timezone);
  if (!range || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new HttpError(400, "A valid date (YYYY-MM-DD) is required");
  const slotMinutes = effectiveSlotMinutes(doctor, clinic);
  const booked = (
    await Appointment.find({
      clinic: clinic._id,
      doctor: doctor._id,
      status: { $in: ACTIVE_STATUSES },
      scheduledAt: { $gte: new Date(range.start.getTime() - 12 * 3600e3), $lte: range.end },
    }).select("scheduledAt durationMinutes")
  ).map((a) => ({
    start: a.scheduledAt,
    end: new Date(a.scheduledAt.getTime() + (a.durationMinutes || slotMinutes) * 60000),
  }));
  const slots = getDaySlots({
    ymd,
    tz: clinic.timezone,
    hours: effectiveHours(doctor, clinic),
    slotMinutes,
    timeOff: doctor.timeOff.map((t) => ({ from: t.from, to: t.to })),
    booked,
  });
  return { date: ymd, timezone: clinic.timezone, slotMinutes, slots };
}

module.exports = {
  getAvailabilityFor, ACTIVE_STATUSES, assertBookable, findBookableDoctor, bookAppointment, bookingLink, sendBookingConfirmation };
