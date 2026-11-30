// Small shared helpers for controllers: consistent errors, id validation, field picking.

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

function isObjectId(value) {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
}

// Express middleware: rejects malformed :id params with a 400 instead of a 500 CastError.
function validateIdParam(req, res, next) {
  if (!isObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  next();
}

// Copies only the listed keys from obj (prevents mass-assignment of arbitrary fields).
function pick(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const key of keys) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

// Only plain strings are accepted for user-supplied text. This also blocks
// NoSQL operator injection such as { "email": { "$gt": "" } }.
function isString(value) {
  return typeof value === "string";
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Validates a list of short strings (allergies, medications...). Returns a cleaned array.
function cleanStringList(value, { max = 20, maxLength = 100, label = "List" } = {}) {
  if (!Array.isArray(value)) throw new HttpError(400, `${label} must be a list`);
  if (value.length > max) throw new HttpError(400, `${label} can have at most ${max} items`);
  const out = [];
  for (const item of value) {
    if (!isString(item)) throw new HttpError(400, `${label} items must be text`);
    const t = item.trim();
    if (t.length > maxLength) throw new HttpError(400, `${label} items must be at most ${maxLength} characters`);
    if (t) out.push(t);
  }
  return out;
}

// Single place that turns any thrown error into a safe JSON response.
// Internal details are logged, never sent to the client.
function handleError(res, err) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message });
  }
  if (err && err.name === "ValidationError") {
    const message = Object.values(err.errors || {})
      .map((e) => e.message)
      .join(", ");
    return res.status(400).json({ message: message || "Validation failed" });
  }
  if (err && err.name === "CastError") {
    return res.status(400).json({ message: `Invalid value for ${err.path}` });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ message: "A record with this value already exists" });
  }
  console.error(err && err.stack ? err.stack : err);
  return res.status(500).json({ message: "Something went wrong on the server" });
}

module.exports = {
  HttpError,
  isObjectId,
  validateIdParam,
  pick,
  isString,
  escapeRegex,
  cleanStringList,
  handleError,
};
