const AuditLog = require("../models/AuditLog");

/**
 * Records who did what. Never throws and never blocks the request: a failed audit write is
 * logged to the console but must not break patient care.
 *
 * @param {Object} req - Express request (needs req.user, optionally req.ip)
 * @param {string} action - e.g. "create", "update", "delete", "view", "login", "status_change"
 * @param {string} entity - e.g. "patient", "appointment", "visit", "doctor", "clinic", "auth"
 * @param {*} [entityId]
 * @param {string} [summary] - short human-readable description (never put clinical details here)
 */
function audit(req, action, entity, entityId, summary) {
  const user = req && req.user;
  if (!user || !user.clinic) return;

  AuditLog.create({
    clinic: user.clinic,
    user: user._id,
    userName: user.name,
    userRole: user.role,
    action,
    entity,
    entityId: entityId ? String(entityId) : undefined,
    summary: summary ? String(summary).slice(0, 300) : undefined,
    ip: req.ip,
  }).catch((err) => console.error("[audit] Failed to write audit log:", err.message));
}

module.exports = { audit };
