const AuditLog = require("../models/AuditLog");
const { HttpError, isObjectId, isString, handleError } = require("../utils/http");
const { dayRange } = require("../utils/time");

// GET /api/audit?entity=&action=&user=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=50   (admin only)
async function getAuditLog(req, res) {
  try {
    const { entity, action, user, from, to } = req.query;
    const filter = { clinic: req.clinicId };

    if (entity !== undefined) {
      if (!isString(entity)) throw new HttpError(400, "Invalid entity");
      filter.entity = entity;
    }
    if (action !== undefined) {
      if (!isString(action)) throw new HttpError(400, "Invalid action");
      filter.action = action;
    }
    if (user !== undefined) {
      if (!isObjectId(user)) throw new HttpError(400, "Invalid user");
      filter.user = user;
    }
    if (from !== undefined || to !== undefined) {
      filter.createdAt = {};
      if (from !== undefined) {
        const r = dayRange(from, req.clinic.timezone);
        if (!r) throw new HttpError(400, "Invalid 'from' date");
        filter.createdAt.$gte = r.start;
      }
      if (to !== undefined) {
        const r = dayRange(to, req.clinic.timezone);
        if (!r) throw new HttpError(400, "Invalid 'to' date");
        filter.createdAt.$lte = r.end;
      }
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    res.json({ items, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { getAuditLog };
