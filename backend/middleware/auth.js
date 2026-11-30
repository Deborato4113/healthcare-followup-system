const jwt = require("jsonwebtoken");
const Doctor = require("../models/Doctor");
const Clinic = require("../models/Clinic");
const { can } = require("../utils/permissions");
const { demoWriteLimit } = require("./demo");

// Verifies the JWT and loads the user AND their clinic. After this middleware:
//   req.user     - the signed-in account (Doctor document, no password)
//   req.clinic   - the Clinic document
//   req.clinicId - shorthand for req.clinic._id; every database query must be scoped by it
async function protect(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Not authorized, no token provided" });
    }

    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    // Short-lived "password OK, now the 2FA code" tokens are not sign-in tokens
    if (decoded.purpose) return res.status(401).json({ message: "Not authorized, token invalid or expired" });

    const user = await Doctor.findById(decoded.id).select("-password");
    if (!user || !user.active) {
      return res.status(401).json({ message: "Not authorized, user not found or inactive" });
    }
    // Tokens issued before a password change / "sign out everywhere" no longer work.
    // (Tokens from before this check existed carry no version and count as version 0.)
    if ((decoded.v || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ message: "Your session has ended. Please sign in again." });
    }
    if (!user.clinic) {
      return res.status(401).json({ message: "This account is not linked to a clinic. Run the migration script." });
    }

    const clinic = await Clinic.findById(user.clinic);
    if (!clinic || !clinic.active) {
      return res.status(401).json({ message: "Not authorized, clinic not found or inactive" });
    }

    req.user = user;
    req.clinic = clinic;
    req.clinicId = clinic._id;
    return demoWriteLimit(req, res, next);
  } catch (err) {
    return res.status(401).json({ message: "Not authorized, token invalid or expired" });
  }
}

// Use after `protect`: requireRole("admin") or requireRole("admin", "doctor")
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden: insufficient permissions" });
    }
    next();
  };
}

// Use after `protect`: requirePermission("billing.manage") - see utils/permissions.js
function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user || !can(req.user.role, permission)) {
      return res.status(403).json({ message: "Forbidden: insufficient permissions" });
    }
    next();
  };
}

module.exports = { protect, requireRole, requirePermission };
