// The public demo: a clinic full of sample data that anyone can enter with one click (no account needed),
// for showing the project to someone who is not going to sign up. Switched on with DEMO_MODE=on.
//
// How it stays safe and tidy:
//  - Nothing real is ever sent: notifyPatient() logs the message but skips delivery for a demo clinic, and
//    utils/email.js refuses addresses on the reserved @demo.invalid domain.
//  - The demo accounts have random passwords nobody knows; the only way in is POST /api/demo/login.
//  - Anything that touches real accounts or secrets (passwords, 2-step sign-in, team accounts, imports,
//    payment keys) is refused inside the demo (middleware/demo.js).
//  - The sample data is rebuilt when someone enters a demo that is older than DEMO_RESET_HOURS (default 12), and on
//    request by the demo admin. This works on serverless hosting too: no scheduler is needed.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");

const DEMO_SLUG = "demo";
const DEMO_DOMAIN = "demo.invalid";

// The accounts a visitor can enter as (role -> account)
const DEMO_LOGINS = {
  admin: { email: `admin@${DEMO_DOMAIN}`, name: "Meera Iyer", role: "admin", label: "Admin" },
  doctor: { email: `doctor@${DEMO_DOMAIN}`, name: "Dr. Rohan Mehta", role: "doctor", specialization: "General physician", label: "Doctor" },
  receptionist: { email: `reception@${DEMO_DOMAIN}`, name: "Priya Nair", role: "receptionist", label: "Reception" },
  accountant: { email: `accounts@${DEMO_DOMAIN}`, name: "Kabir Shah", role: "accountant", label: "Accounts" },
};
// A second doctor with no login of their own, so the calendar and doctor pickers have more than one
const EXTRA_DOCTOR = { email: `sana@${DEMO_DOMAIN}`, name: "Dr. Sana Khan", role: "doctor", specialization: "Paediatrician" };

const demoEnabled = () => String(process.env.DEMO_MODE || "").toLowerCase() === "on";
const resetHours = () => {
  const n = Number(process.env.DEMO_RESET_HOURS);
  return Number.isFinite(n) && n > 0 ? n : 12;
};

// Is this clinic the demo? Only asked on a demo site (DEMO_MODE=on), and remembered for a minute.
const cache = new Map();
async function isDemoClinic(clinicId) {
  if (!demoEnabled() || !clinicId) return false;
  const key = String(clinicId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const clinic = await Clinic.findById(clinicId);
  const value = Boolean(clinic && clinic.isDemo);
  cache.set(key, { value, at: Date.now() });
  return value;
}

async function findDemoClinic() {
  return Clinic.findOne({ isDemo: true });
}

// Makes sure the demo clinic exists and is not stale. Returns the clinic.
//  resetIfStale=false: only create it when missing (used by the harmless setup-status call)
async function ensureDemoClinic({ resetIfStale = true, force = false } = {}) {
  const { seedDemo } = require("./demoSeed");
  let clinic = await findDemoClinic();
  if (!clinic) {
    try {
      // demoSeededAt is set straight away so a second visitor arriving mid-build does not start another rebuild
      clinic = await Clinic.create({ name: "Sunrise Family Clinic (Demo)", slug: DEMO_SLUG, isDemo: true, demoSeededAt: new Date() });
    } catch (err) {
      // Two first visits at once: the other one created it
      clinic = await findDemoClinic();
      if (!clinic) throw err;
      return clinic;
    }
    await seedDemo(clinic);
    return findDemoClinic();
  }
  const stale = !clinic.demoSeededAt || Date.now() - new Date(clinic.demoSeededAt).getTime() > resetHours() * 3600 * 1000;
  if (force || (resetIfStale && stale)) {
    // Claim the reset so two visitors arriving together do not both rebuild it
    const claimed = await Clinic.findOneAndUpdate(
      { _id: clinic._id, demoSeededAt: clinic.demoSeededAt || null },
      { $set: { demoSeededAt: new Date() } },
      { new: true }
    );
    if (claimed) {
      await seedDemo(claimed);
      return findDemoClinic();
    }
  }
  return clinic;
}

// Creates or refreshes the demo accounts (random passwords: nobody can sign in with a password)
async function ensureDemoAccounts(clinic) {
  const out = {};
  for (const [key, def] of [...Object.entries(DEMO_LOGINS), ["sana", EXTRA_DOCTOR]]) {
    let doctor = await Doctor.findOne({ email: def.email });
    const fields = { clinic: clinic._id, name: def.name, role: def.role, specialization: def.specialization, active: true };
    if (!doctor) {
      doctor = await Doctor.create({ ...fields, email: def.email, password: await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 8) });
    } else {
      // Put it back as it was (a visitor may have changed the name or schedule), keeping the same id so open sessions survive
      Object.assign(doctor, fields, { weeklyHours: [], timeOff: [], slotMinutes: null });
      doctor.twoFactor = { enabled: false };
      await doctor.save();
    }
    out[key] = doctor;
  }
  return out;
}

module.exports = {
  DEMO_SLUG,
  DEMO_DOMAIN,
  DEMO_LOGINS,
  EXTRA_DOCTOR,
  demoEnabled,
  resetHours,
  isDemoClinic,
  findDemoClinic,
  ensureDemoClinic,
  ensureDemoAccounts,
};
