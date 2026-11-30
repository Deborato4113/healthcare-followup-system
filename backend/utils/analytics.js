// Clinic analytics, computed from plain records (so it can be tested without a database).
const { DateTime } = require("luxon");

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const RESOLVED = ["completed", "no-show"];

/**
 * @param {Object} input
 * @param {Array}  input.appointments  { scheduledAt, status, source, doctor, patient, reminder24hSentAt }
 * @param {Array}  input.doctors       { _id, name }
 * @param {Array}  input.feedback      { rating }
 * @param {Array}  input.messages      { channel, status, type }
 * @param {number} input.newPatients
 * @param {number} input.totalPatients
 * @param {string} input.tz            clinic timezone
 * @param {Date}   input.start / input.end  the range
 */
function buildOverview({ appointments, doctors, feedback, messages, newPatients, totalPatients, tz, start, end }) {
  const byStatus = {};
  const bySource = {};
  const byWeekday = Array.from({ length: 7 }, () => 0); // Monday..Sunday
  const byHour = Array.from({ length: 24 }, () => 0);
  const perDoctor = new Map();
  const perPatient = new Map();
  const reminded = { total: 0, noShows: 0 };
  const notReminded = { total: 0, noShows: 0 };

  const days = Math.ceil((end - start) / 86400000);
  const monthly = days > 92;
  const buckets = new Map();

  for (const a of appointments) {
    byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    bySource[a.source || "staff"] = (bySource[a.source || "staff"] || 0) + 1;

    const local = DateTime.fromJSDate(new Date(a.scheduledAt), { zone: tz });
    const key = monthly ? local.toFormat("yyyy-MM") : local.toFormat("yyyy-MM-dd");
    const bucket = buckets.get(key) || { key, total: 0, completed: 0, noShow: 0, cancelled: 0 };
    bucket.total += 1;
    if (a.status === "completed") bucket.completed += 1;
    if (a.status === "no-show") bucket.noShow += 1;
    if (a.status === "cancelled") bucket.cancelled += 1;
    buckets.set(key, bucket);

    if (a.status !== "cancelled") {
      byWeekday[local.weekday - 1] += 1;
      byHour[local.hour] += 1;
    }

    const docKey = String(a.doctor);
    const d = perDoctor.get(docKey) || { total: 0, completed: 0, noShow: 0, cancelled: 0 };
    d.total += 1;
    if (a.status === "completed") d.completed += 1;
    if (a.status === "no-show") d.noShow += 1;
    if (a.status === "cancelled") d.cancelled += 1;
    perDoctor.set(docKey, d);

    if (a.status !== "cancelled") perPatient.set(String(a.patient), (perPatient.get(String(a.patient)) || 0) + 1);

    // Do reminders work? Compare no-show rates of visits that did / did not get a reminder
    if (RESOLVED.includes(a.status)) {
      const group = a.reminder24hSentAt ? reminded : notReminded;
      group.total += 1;
      if (a.status === "no-show") group.noShows += 1;
    }
  }

  const completed = byStatus.completed || 0;
  const noShows = byStatus["no-show"] || 0;
  const cancelled = byStatus.cancelled || 0;
  const total = appointments.length;
  const resolved = completed + noShows;

  const names = new Map(doctors.map((d) => [String(d._id), d.name]));
  const doctorRows = [...perDoctor.entries()]
    .map(([id, d]) => ({
      doctor: id,
      name: names.get(id) || "Former doctor",
      ...d,
      noShowRatePercent: pct(d.noShow, d.completed + d.noShow),
    }))
    .sort((a, b) => b.total - a.total);

  const ratings = feedback.map((f) => f.rating).filter((r) => Number.isFinite(r));

  return {
    appointments: {
      total,
      byStatus,
      bySource,
      completed,
      noShows,
      cancelled,
      noShowRatePercent: pct(noShows, resolved),
      cancellationRatePercent: pct(cancelled, total),
      series: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)),
      seriesUnit: monthly ? "month" : "day",
      byWeekday,
      byHour,
    },
    reminders: {
      remindedVisits: reminded.total,
      noShowRatePercentReminded: pct(reminded.noShows, reminded.total),
      notRemindedVisits: notReminded.total,
      noShowRatePercentNotReminded: pct(notReminded.noShows, notReminded.total),
    },
    doctors: doctorRows,
    patients: {
      total: totalPatients,
      new: newPatients,
      seen: perPatient.size,
      returning: [...perPatient.values()].filter((n) => n >= 2).length,
    },
    feedback: {
      count: ratings.length,
      average: ratings.length ? Math.round((ratings.reduce((s, r) => s + r, 0) / ratings.length) * 10) / 10 : 0,
    },
    messages: summariseMessages(messages),
  };
}

// Delivery picture of the messages sent: how many arrived, were read, failed, or are still unconfirmed.
function summariseMessages(messages) {
  const byStatus = { sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 };
  const byChannel = {};
  for (const m of messages) {
    if (m.type === "inbound_reply") continue;
    byStatus[m.status] = (byStatus[m.status] || 0) + 1;
    const c = (byChannel[m.channel] = byChannel[m.channel] || { total: 0, delivered: 0, read: 0, failed: 0, sent: 0, skipped: 0 });
    c.total += 1;
    c[m.status] = (c[m.status] || 0) + 1;
  }
  const attempted = byStatus.sent + byStatus.delivered + byStatus.read + byStatus.failed;
  const arrived = byStatus.delivered + byStatus.read;
  return {
    total: attempted + byStatus.skipped,
    byStatus,
    byChannel,
    // "sent" = accepted by the provider but no receipt yet (some channels never send receipts)
    deliveredPercent: pct(arrived, attempted),
    readPercent: pct(byStatus.read, attempted),
    failedPercent: pct(byStatus.failed, attempted),
  };
}

module.exports = { buildOverview, summariseMessages, pct };
