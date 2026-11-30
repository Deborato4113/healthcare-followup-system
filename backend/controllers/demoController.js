const jwt = require("jsonwebtoken");
const Doctor = require("../models/Doctor");
const { HttpError, handleError } = require("../utils/http");
const { userPayload } = require("./authController");
const { audit } = require("../utils/audit");
const { DEMO_LOGINS, demoEnabled, ensureDemoClinic } = require("../utils/demo");

const DEMO_SESSION = "12h";
const MIN_RESET_GAP_MS = 2 * 60 * 1000;

// POST /api/demo/login  { role: "admin" | "doctor" | "receptionist" | "accountant" }
// One click into the demo clinic, as that role. Only exists when DEMO_MODE=on.
async function demoLogin(req, res) {
  try {
    if (!demoEnabled()) return res.status(404).json({ message: "Not found" });
    const role = (req.body || {}).role;
    if (typeof role !== "string" || !Object.prototype.hasOwnProperty.call(DEMO_LOGINS, role)) {
      throw new HttpError(400, `Choose a role: ${Object.keys(DEMO_LOGINS).join(", ")}`);
    }

    // Builds the clinic on the first visit and rebuilds it when it is older than DEMO_RESET_HOURS
    const clinic = await ensureDemoClinic({ resetIfStale: true });
    const doctor = await Doctor.findOne({ email: DEMO_LOGINS[role].email });
    if (!doctor || !doctor.active) throw new HttpError(503, "The demo is getting ready. Please try again in a moment.");

    const token = jwt.sign({ id: String(doctor._id), v: doctor.tokenVersion || 0 }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: DEMO_SESSION });
    res.json({ ...userPayload(doctor, clinic), token });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/demo/reset  (the demo's admin) - puts all the sample data back
async function demoReset(req, res) {
  try {
    if (!req.clinic.isDemo) throw new HttpError(403, "Only the demo clinic can be reset");
    const seededAt = req.clinic.demoSeededAt ? new Date(req.clinic.demoSeededAt).getTime() : 0;
    if (Date.now() - seededAt < MIN_RESET_GAP_MS) throw new HttpError(429, "The demo was only just reset. Give it a minute.");
    await ensureDemoClinic({ force: true });
    audit(req, "demo_reset", "clinic", req.clinicId, "Reset the demo data");
    res.json({ message: "The demo has been reset to its sample data." });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { demoLogin, demoReset };
