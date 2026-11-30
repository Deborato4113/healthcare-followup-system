const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Feedback = require("../models/Feedback");
const MessageLog = require("../models/MessageLog");
const { HttpError, isObjectId, handleError } = require("../utils/http");
const { dayRange, DAY_MS } = require("../utils/time");
const { buildOverview } = require("../utils/analytics");

const MAX_RANGE_DAYS = 400;
const MAX_ROWS = 100000;

// Reads ?from=&to= (clinic-local dates). Default: the last 30 days up to the end of today.
function readRange(query, tz) {
  const today = dayRange(undefined, tz);
  let end = today.end;
  let start = new Date(today.start.getTime() - 29 * DAY_MS);
  if (query.from !== undefined) {
    const r = dayRange(query.from, tz);
    if (!r) throw new HttpError(400, "Invalid 'from' date");
    start = r.start;
  }
  if (query.to !== undefined) {
    const r = dayRange(query.to, tz);
    if (!r) throw new HttpError(400, "Invalid 'to' date");
    end = r.end;
  }
  if (end < start) throw new HttpError(400, "'to' must not be before 'from'");
  if (end - start > MAX_RANGE_DAYS * DAY_MS) throw new HttpError(400, `Please choose a range of at most ${MAX_RANGE_DAYS} days`);
  return { start, end };
}

// GET /api/analytics/overview?from=YYYY-MM-DD&to=YYYY-MM-DD&doctor=<id>
async function overview(req, res) {
  try {
    const tz = req.clinic.timezone;
    const { start, end } = readRange(req.query, tz);

    const apptFilter = { clinic: req.clinicId, scheduledAt: { $gte: start, $lte: end } };
    if (req.query.doctor !== undefined) {
      if (!isObjectId(req.query.doctor)) throw new HttpError(400, "Invalid doctor");
      apptFilter.doctor = req.query.doctor;
    }
    const inRange = { $gte: start, $lte: end };

    const [appointments, doctors, feedback, messages, newPatients, totalPatients] = await Promise.all([
      Appointment.find(apptFilter).select("scheduledAt status source doctor patient reminder24hSentAt").limit(MAX_ROWS).lean(),
      Doctor.find({ clinic: req.clinicId }).select("name").lean(),
      Feedback.find({ clinic: req.clinicId, createdAt: inRange }).select("rating").limit(MAX_ROWS).lean(),
      MessageLog.find({ clinic: req.clinicId, createdAt: inRange }).select("channel status type").limit(MAX_ROWS).lean(),
      Patient.countDocuments({ clinic: req.clinicId, createdAt: inRange }),
      Patient.countDocuments({ clinic: req.clinicId }),
    ]);

    res.json({
      range: { from: start, to: end },
      ...buildOverview({ appointments, doctors, feedback, messages, newPatients, totalPatients, tz, start, end }),
    });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { overview, readRange, MAX_ROWS };
