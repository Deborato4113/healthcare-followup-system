const Notification = require("../models/Notification");
const { ROLES } = require("./permissions");

// Roles that deal with the front desk, with money, or with everything
const FRONT_DESK = ["admin", "receptionist", "staff", "doctor"];
const MONEY = ["admin", "accountant", "receptionist", "staff"];
const ADMINS = ["admin"];

/**
 * Adds an alert to the staff inbox. Never throws: an alert must never break the thing that caused it.
 * Returns the created document (or null) so tests can check it.
 * `dedupeHours`: skip when an identical alert was raised within that many hours.
 */
async function notifyStaff(clinicId, { type, title, body, link, roles = ROLES, dedupeHours }) {
  try {
    if (!clinicId || !title) return null;
    // Same alert already raised recently (e.g. a message that keeps failing): do not pile up copies
    if (dedupeHours && (await Notification.exists({ clinic: clinicId, type, title, createdAt: { $gte: new Date(Date.now() - dedupeHours * 3600 * 1000) } }))) {
      return null;
    }
    return await Notification.create({
      clinic: clinicId,
      type,
      title: String(title).slice(0, 140),
      body: body ? String(body).slice(0, 400) : undefined,
      link: link ? String(link).slice(0, 200) : undefined,
      roles,
    });
  } catch (err) {
    console.error("[inbox] Could not create notification:", err.message);
    return null;
  }
}

module.exports = { notifyStaff, FRONT_DESK, MONEY, ADMINS };
