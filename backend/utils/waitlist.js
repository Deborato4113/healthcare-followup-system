// Waiting list: when a slot is freed it is offered to the oldest matching entry, who has a limited
// time to accept (reply YES on WhatsApp, or staff books them). Offers that expire pass to the next person.

const Waitlist = require("../models/Waitlist");
const Doctor = require("../models/Doctor");
const { isBookable } = require("./permissions");
const Clinic = require("../models/Clinic");
const { assertBookable, findBookableDoctor, bookAppointment, bookingLink } = require("./booking");
const { effectiveSlotMinutes } = require("./schedule");
const { notifyPatient } = require("./notify");
const { compose, formatWhen } = require("./messages");
const { formatDoctor } = require("./text");
const { ymdInZone } = require("./time");

const OFFER_MINUTES = Math.max(parseInt(process.env.WAITLIST_OFFER_MINUTES || "", 10) || 120, 5);

// Offers a freed slot to the first matching waiting entry. Never throws.
// Returns the entry that received the offer, or null.
async function offerFreedSlot(clinic, doctorId, start, durationMinutes, { excludePatient } = {}) {
  try {
    const doctor = await Doctor.findOne({ _id: doctorId, clinic: clinic._id, active: true });
    if (!doctor || !isBookable(doctor)) return null;

    const duration = durationMinutes || effectiveSlotMinutes(doctor, clinic);
    try {
      await assertBookable(clinic, doctor, start, duration); // gone, in the past, or time off
    } catch {
      return null;
    }

    const now = new Date();
    const outstanding = await Waitlist.findOne({
      clinic: clinic._id,
      status: "offered",
      "offer.doctor": doctor._id,
      "offer.start": start,
      "offer.expiresAt": { $gt: now },
    });
    if (outstanding) return null; // someone is already considering this slot

    const ymd = ymdInZone(start, clinic.timezone);
    const candidates = await Waitlist.find({
      clinic: clinic._id,
      status: "waiting",
      fromDate: { $lte: ymd },
      toDate: { $gte: ymd },
      $or: [{ doctor: null }, { doctor: doctor._id }],
      ...(excludePatient ? { patient: { $ne: excludePatient } } : {}),
    })
      .sort({ createdAt: 1 })
      .limit(20)
      .populate("patient");

    for (const entry of candidates) {
      const patient = entry.patient;
      if (!patient || patient.messagingOptOut) continue;

      // Claim atomically so two parallel cancellations never offer the same entry twice
      const claimed = await Waitlist.findOneAndUpdate(
        { _id: entry._id, status: "waiting" },
        {
          $set: {
            status: "offered",
            offer: { doctor: doctor._id, start, durationMinutes: duration, expiresAt: new Date(now.getTime() + OFFER_MINUTES * 60000) },
          },
        },
        { new: true }
      );
      if (!claimed) continue;

      const when = formatWhen(start, clinic, patient.language);
      const doctorName = formatDoctor(doctor.name);
      const m = compose("waitlistOffer", patient, {
        clinic: clinic.name,
        doctor: doctorName,
        when,
        minutes: OFFER_MINUTES,
        link: bookingLink(clinic),
      });
      const result = await notifyPatient({
        patient,
        type: "waitlist_offer",
        ...m,
        templateParams: [patient.name, doctorName, when],
      });
      if (result.success && !result.skipped) return claimed;

      await Waitlist.updateOne({ _id: entry._id }, { $set: { status: "waiting" }, $unset: { offer: 1 } });
    }
  } catch (err) {
    console.error("[waitlist] offerFreedSlot failed:", err.message);
  }
  return null;
}

// The unexpired offer a patient (any of these patient records) is currently holding.
function findActiveOffer(patientIds) {
  return Waitlist.findOne({
    patient: { $in: patientIds },
    status: "offered",
    "offer.expiresAt": { $gt: new Date() },
  }).sort({ updatedAt: -1 });
}

// The patient said YES. Returns { ok: true, appointment } or { ok: false } if the slot is gone.
async function acceptOffer(entry, clinic, patient) {
  try {
    const doctor = await findBookableDoctor(clinic._id, entry.offer.doctor);
    const appointment = await bookAppointment({
      clinic,
      patient,
      doctor,
      start: entry.offer.start,
      durationMinutes: entry.offer.durationMinutes,
      source: "waitlist",
    });
    entry.status = "booked";
    entry.appointment = appointment._id;
    await entry.save();
    return { ok: true, appointment };
  } catch (err) {
    entry.status = "waiting";
    entry.offer = undefined;
    await entry.save().catch(() => {});
    return { ok: false, error: err.message };
  }
}

// The patient said NO: stays on the list, and the slot goes to the next person.
async function declineOffer(entry, clinic) {
  const { doctor, start, durationMinutes } = entry.offer;
  const patientId = entry.patient;
  entry.status = "waiting";
  entry.offer = undefined;
  await entry.save();
  await offerFreedSlot(clinic, doctor, start, durationMinutes, { excludePatient: patientId });
}

// Cron: offers nobody answered go back to "waiting" and are passed on; entries whose dates are past expire.
async function processWaitlist() {
  const now = new Date();
  const clinics = await Clinic.find({ active: true });
  for (const clinic of clinics) {
    try {
      const stale = await Waitlist.find({ clinic: clinic._id, status: "offered", "offer.expiresAt": { $lte: now } });
      for (const entry of stale) {
        const { doctor, start, durationMinutes } = entry.offer || {};
        const patientId = entry.patient;
        entry.status = "waiting";
        entry.offer = undefined;
        await entry.save();
        if (doctor && start) await offerFreedSlot(clinic, doctor, start, durationMinutes, { excludePatient: patientId });
      }

      await Waitlist.updateMany(
        { clinic: clinic._id, status: "waiting", toDate: { $lt: ymdInZone(now, clinic.timezone) } },
        { $set: { status: "expired" } }
      );
    } catch (err) {
      console.error(`[waitlistJob] clinic ${clinic._id} failed:`, err.message);
    }
  }
}

module.exports = { OFFER_MINUTES, offerFreedSlot, findActiveOffer, acceptOffer, declineOffer, processWaitlist };
