const { can } = require("../utils/permissions");
const Service = require("../models/Service");
const { HttpError, isString, handleError } = require("../utils/http");
const { isMinorAmount } = require("../utils/money");
const { audit } = require("../utils/audit");

function clean(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    if (!isString(body.name) || !body.name.trim() || body.name.length > 120) throw new HttpError(400, "Enter a service name (up to 120 characters)");
    out.name = body.name.trim();
  }
  if (!partial || body.price !== undefined) {
    if (!isMinorAmount(body.price)) throw new HttpError(400, "Enter a valid price");
    out.price = body.price;
  }
  if (body.taxRate !== undefined) {
    const r = body.taxRate;
    if (typeof r !== "number" || !Number.isFinite(r) || r < 0 || r > 100 || Math.round(r * 100) / 100 !== r) {
      throw new HttpError(400, "The tax rate must be between 0 and 100 with at most 2 decimals");
    }
    out.taxRate = r;
  }
  if (body.code !== undefined) {
    if (!isString(body.code) || body.code.length > 20) throw new HttpError(400, "The code is too long (20 characters max)");
    out.code = body.code.trim();
  }
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw new HttpError(400, "Invalid value for active");
    out.active = body.active;
  }
  return out;
}

// GET /api/billing/services   (?all=1 also lists deactivated services, admin only)
async function listServices(req, res) {
  try {
    const filter = { clinic: req.clinicId };
    if (!(req.query.all === "1" && can(req.user.role, "billing.manage"))) filter.active = true;
    res.json(await Service.find(filter).sort({ name: 1 }).limit(500));
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/services  (admin)
async function createService(req, res) {
  try {
    const service = await Service.create({ ...clean(req.body || {}), clinic: req.clinicId });
    audit(req, "create", "service", service._id, `Added service "${service.name}"`);
    res.status(201).json(service);
  } catch (err) {
    handleError(res, err);
  }
}

// PUT /api/billing/services/:id  (admin). Changing a price never changes invoices that already exist.
async function updateService(req, res) {
  try {
    const changes = clean(req.body || {}, { partial: true });
    const service = await Service.findOneAndUpdate({ _id: req.params.id, clinic: req.clinicId }, { $set: changes }, { new: true, runValidators: true });
    if (!service) throw new HttpError(404, "Service not found");
    audit(req, "update", "service", service._id, `Updated service "${service.name}"`);
    res.json(service);
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { listServices, createService, updateService };
