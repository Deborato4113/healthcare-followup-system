// One-off migration: converts existing patients' phone numbers to E.164
// (e.g. "98765 43210" -> "+919876543210") so WhatsApp replies can be matched.
//
// Usage (from the backend folder):
//   node scripts/normalizePhones.js          # dry run, only prints what would change
//   node scripts/normalizePhones.js --apply  # actually saves the changes

require("dotenv").config();
const mongoose = require("mongoose");
const Patient = require("../models/Patient");
const { normalizePhone, E164_RE } = require("../utils/text");

async function main() {
  const apply = process.argv.includes("--apply");
  await mongoose.connect(process.env.MONGODB_URI);

  const patients = await Patient.find({}).lean();
  let changed = 0;
  let invalid = 0;

  for (const p of patients) {
    const normalized = normalizePhone(p.phone);

    if (!E164_RE.test(normalized)) {
      invalid++;
      console.log(`INVALID  ${p._id}  "${p.phone}"  (fix manually)`);
      continue;
    }
    if (normalized === p.phone) continue;

    changed++;
    console.log(`${apply ? "UPDATE " : "WOULD  "} ${p._id}  "${p.phone}" -> "${normalized}"`);
    if (apply) {
      try {
        await Patient.collection.updateOne({ _id: p._id }, { $set: { phone: normalized } });
      } catch (err) {
        console.log(`  failed: ${err.message} (probably a duplicate number)`);
      }
    }
  }

  console.log(`\n${patients.length} patients checked, ${changed} to change, ${invalid} invalid.`);
  if (!apply && changed) console.log("Dry run only. Re-run with --apply to save.");
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
