// Pure scheduling logic (no database): working hours, time off, slot generation, and the
// "can this appointment be booked?" check shared by booking, rescheduling and the slot picker.
//
// Working hours are a list of { day: 1-7 (ISO: Monday=1 ... Sunday=7), start: "HH:mm", end: "HH:mm" }.
// Several entries may exist for one day (e.g. 09:00-13:00 and 14:00-17:00 for a lunch break).

const { DateTime } = require("luxon");

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// Validates user-supplied working hours. Returns { value } or { error }.
function validateWeeklyHours(hours) {
  if (!Array.isArray(hours) || hours.length > 42) return { error: "Working hours must be a list of up to 42 entries" };

  const out = [];
  for (const h of hours) {
    const ok =
      h &&
      Number.isInteger(h.day) &&
      h.day >= 1 &&
      h.day <= 7 &&
      typeof h.start === "string" &&
      typeof h.end === "string" &&
      HHMM.test(h.start) &&
      HHMM.test(h.end) &&
      toMinutes(h.start) < toMinutes(h.end);
    if (!ok) {
      return { error: "Each working-hours entry needs a day (1-7) and a start time (HH:mm) earlier than its end time" };
    }
    out.push({ day: h.day, start: h.start, end: h.end });
  }

  const byDay = {};
  for (const o of out) (byDay[o.day] = byDay[o.day] || []).push(o);
  for (const list of Object.values(byDay)) {
    list.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 1; i < list.length; i++) {
      if (toMinutes(list[i].start) < toMinutes(list[i - 1].end)) {
        return { error: "Working hours overlap on the same day" };
      }
    }
  }
  return { value: out };
}

// A doctor with no personal schedule follows the clinic's working hours.
function effectiveHours(doctor, clinic) {
  const own = doctor && doctor.weeklyHours && doctor.weeklyHours.length ? doctor.weeklyHours : null;
  const source = own || (clinic && clinic.settings && clinic.settings.workingHours) || [];
  return source.map((h) => ({ day: h.day, start: h.start, end: h.end }));
}

function effectiveSlotMinutes(doctor, clinic) {
  return (doctor && doctor.slotMinutes) || (clinic && clinic.settings && clinic.settings.slotMinutes) || 15;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

// The working windows (as luxon DateTimes in tz) for a given calendar day.
function windowsForDay(ymd, tz, hours) {
  const day = DateTime.fromISO(ymd, { zone: tz });
  if (!day.isValid) return [];
  return hours
    .filter((h) => h.day === day.weekday)
    .sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
    .map((h) => ({
      start: day.set({ hour: Number(h.start.slice(0, 2)), minute: Number(h.start.slice(3)), second: 0, millisecond: 0 }),
      end: day.set({ hour: Number(h.end.slice(0, 2)), minute: Number(h.end.slice(3)), second: 0, millisecond: 0 }),
    }));
}

/**
 * Bookable slots for one doctor on one day.
 * @param {Object} p
 * @param {string} p.ymd - "YYYY-MM-DD" in the clinic timezone
 * @param {string} p.tz
 * @param {Array}  p.hours - effective working hours
 * @param {number} p.slotMinutes
 * @param {Array<{from: Date, to: Date}>} [p.timeOff]
 * @param {Array<{start: Date, end: Date}>} [p.booked] - existing active appointments
 * @param {Date} [p.now]
 */
function getDaySlots({ ymd, tz, hours, slotMinutes, timeOff = [], booked = [], now = new Date() }) {
  const slots = [];
  for (const w of windowsForDay(ymd, tz, hours)) {
    let s = w.start;
    while (s.plus({ minutes: slotMinutes }) <= w.end) {
      const e = s.plus({ minutes: slotMinutes });
      const start = s.toJSDate();
      const end = e.toJSDate();

      let reason = null;
      if (start <= now) reason = "past";
      else if (timeOff.some((t) => overlaps(start, end, t.from, t.to))) reason = "time-off";
      else if (booked.some((b) => overlaps(start, end, b.start, b.end))) reason = "booked";

      slots.push({ start: start.toISOString(), end: end.toISOString(), available: !reason, reason });
      s = e;
    }
  }
  return slots;
}

/**
 * Can an appointment starting at `start` for `durationMinutes` be booked?
 * Returns { ok: true } or { ok: false, status, message }.
 */
function checkBookable({
  start,
  durationMinutes,
  tz,
  hours,
  timeOff = [],
  booked = [],
  now = new Date(),
  graceMs = 5 * 60 * 1000,
}) {
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

  if (start.getTime() < now.getTime() - graceMs) {
    return { ok: false, status: 400, message: "Appointments cannot be booked in the past" };
  }

  const ymd = DateTime.fromJSDate(start, { zone: tz }).toISODate();
  const inside = windowsForDay(ymd, tz, hours).some(
    (w) => start >= w.start.toJSDate() && end <= w.end.toJSDate()
  );
  if (!inside) {
    return { ok: false, status: 400, message: "That time is outside the doctor's working hours" };
  }

  if (timeOff.some((t) => overlaps(start, end, t.from, t.to))) {
    return { ok: false, status: 409, message: "The doctor is unavailable at that time" };
  }
  if (booked.some((b) => overlaps(start, end, b.start, b.end))) {
    return { ok: false, status: 409, message: "This doctor already has an appointment at that time" };
  }
  return { ok: true, end };
}

module.exports = {
  validateWeeklyHours,
  effectiveHours,
  effectiveSlotMinutes,
  getDaySlots,
  checkBookable,
  windowsForDay,
  overlaps,
  toMinutes,
};
