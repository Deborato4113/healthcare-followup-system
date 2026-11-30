const MessageLog = require("../models/MessageLog");
const { HttpError, isObjectId, handleError } = require("../utils/http");
const { parsePaging, pageInfo } = require("../utils/paginate");
const { dayRange } = require("../utils/time");
const { summariseMessages } = require("../utils/analytics");
const { readRange, MAX_ROWS } = require("./analyticsController");

const STATUSES = ["sent", "delivered", "read", "failed", "skipped"];
const CHANNELS = ["whatsapp", "sms", "email"];

// Builds the filter for the message log. Replies FROM patients are not "messages we sent", so they are left out
// unless asked for explicitly.
function messageFilter(req) {
  const { status, channel, type, patient, from, to } = req.query;
  const tz = req.clinic.timezone;
  const filter = { clinic: req.clinicId };

  if (status !== undefined) {
    if (!STATUSES.includes(status)) throw new HttpError(400, "Invalid status");
    filter.status = status;
  }
  if (channel !== undefined) {
    if (!CHANNELS.includes(channel)) throw new HttpError(400, "Invalid channel");
    filter.channel = channel;
  }
  if (type !== undefined) {
    if (typeof type !== "string" || type.length > 40 || !/^[a-z0-9_]+$/.test(type)) throw new HttpError(400, "Invalid type");
    filter.type = type;
  } else {
    filter.type = { $ne: "inbound_reply" };
  }
  if (patient !== undefined) {
    if (!isObjectId(patient)) throw new HttpError(400, "Invalid patient");
    filter.patient = patient;
  }
  if (from !== undefined || to !== undefined) {
    filter.createdAt = {};
    if (from !== undefined) {
      const r = dayRange(from, tz);
      if (!r) throw new HttpError(400, "Invalid 'from' date");
      filter.createdAt.$gte = r.start;
    }
    if (to !== undefined) {
      const r = dayRange(to, tz);
      if (!r) throw new HttpError(400, "Invalid 'to' date");
      filter.createdAt.$lte = r.end;
    }
  }
  return filter;
}

// GET /api/messages?status=&channel=&type=&patient=&from=&to=&page=&limit=
async function listMessages(req, res) {
  try {
    const filter = messageFilter(req);
    const paging = parsePaging({ ...req.query, page: req.query.page || 1 }, { defaultLimit: 25, maxLimit: 100 });
    const [items, total] = await Promise.all([
      MessageLog.find(filter)
        .select("patient appointment type channel status content errorMessage deliveredAt readAt createdAt")
        .populate("patient", "name phone")
        .sort({ createdAt: -1 })
        .skip(paging.skip)
        .limit(paging.limit),
      MessageLog.countDocuments(filter),
    ]);
    res.json({ items, ...pageInfo(total, paging) });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/messages/summary?from=&to=   (default: last 30 days)
async function messageSummary(req, res) {
  try {
    const { start, end } = readRange(req.query, req.clinic.timezone);
    const messages = await MessageLog.find({ clinic: req.clinicId, createdAt: { $gte: start, $lte: end } })
      .select("channel status type")
      .limit(MAX_ROWS)
      .lean();
    res.json({ range: { from: start, to: end }, ...summariseMessages(messages) });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { listMessages, messageSummary, messageFilter };
