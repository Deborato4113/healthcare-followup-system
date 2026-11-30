// One-time migration to the multi-clinic data model (Phase 1).
//
// What it does:
//   1. Creates a clinic for your existing data (or reuses the first one) and copies the old
//      REMINDER_HOURS_BEFORE / FOLLOWUP_DAYS_AFTER values from .env into its settings.
//   2. Stamps every existing doctor, patient, appointment and message log with that clinic.
//   3. Replaces the old global-unique phone index with the new "unique per clinic" one.
//
// Safe to run more than once. Run it BEFORE starting the new server version.
//
// Usage (from the backend folder):
//   node scripts/migratePhase1.js --clinic-name "City Care Clinic"           # dry run
//   node scripts/migratePhase1.js --clinic-name "City Care Clinic" --apply   # make the changes
// Optional: --timezone Asia/Kolkata --country IN

require("dotenv").config();
const mongoose = require("mongoose");
const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const MessageLog = require("../models/MessageLog");
const { regionFor } = require("../utils/regions");
const { isValidZone } = require("../utils/time");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const clinicName = arg("clinic-name", "My Clinic");
  const region = regionFor(arg("country", "IN")) || regionFor("IN");
  const timezone = arg("timezone", region.timezone);

  if (!isValidZone(timezone)) throw new Error(`Invalid timezone: ${timezone}`);

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(apply ? "APPLYING changes\n" : "DRY RUN (nothing will be changed; add --apply to save)\n");

  let clinic = await Clinic.findOne().sort({ createdAt: 1 });
  if (clinic) {
    console.log(`Using existing clinic: ${clinic.name} (${clinic._id})`);
  } else {
    const settings = {};
    if (process.env.REMINDER_HOURS_BEFORE) settings.reminderHoursBefore = parseInt(process.env.REMINDER_HOURS_BEFORE, 10);
    if (process.env.FOLLOWUP_DAYS_AFTER) settings.followUpDaysAfter = parseInt(process.env.FOLLOWUP_DAYS_AFTER, 10);
    const data = {
      name: clinicName,
      country: region.code,
      timezone,
      currency: region.currency,
      defaultCountryCode: region.callingCode,
      settings,
    };
    console.log(`Would create clinic: ${clinicName} (${timezone}, ${region.currency})`);
    if (apply) {
      clinic = await Clinic.create(data);
      console.log(`Created clinic ${clinic._id}`);
    }
  }

  const unassigned = { $or: [{ clinic: { $exists: false } }, { clinic: null }] };
  for (const [label, Model] of [
    ["doctors/staff", Doctor],
    ["patients", Patient],
    ["appointments", Appointment],
    ["message logs", MessageLog],
  ]) {
    const count = await Model.collection.countDocuments(unassigned);
    console.log(`${label}: ${count} without a clinic`);
    if (apply && count && clinic) {
      await Model.collection.updateMany(unassigned, { $set: { clinic: clinic._id } });
    }
  }

  if (apply) {
    // The old index made phone numbers unique across the whole database
    try {
      await Patient.collection.dropIndex("phone_1");
      console.log("Dropped old unique index phone_1");
    } catch (err) {
      console.log(`Old phone index not dropped (${err.codeName || err.message}) - fine if already migrated`);
    }
    for (const Model of [Clinic, Doctor, Patient, Appointment, MessageLog]) await Model.syncIndexes();
    console.log("Indexes synced");
  }

  await mongoose.disconnect();
  console.log(apply ? "\nDone." : "\nDry run finished. Re-run with --apply to make the changes.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
