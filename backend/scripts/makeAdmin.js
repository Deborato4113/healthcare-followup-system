// Makes an existing account an admin.
//
// Usage (from the backend folder):
//   node scripts/makeAdmin.js --email someone@example.com
// With no --email it lists every account and its role.

require("dotenv").config();
const mongoose = require("mongoose");
const Doctor = require("../models/Doctor");

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : undefined;
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set in .env");
  await mongoose.connect(process.env.MONGODB_URI);

  const email = arg("email");
  if (!email) {
    const all = await Doctor.find({}).select("name email role active").sort({ name: 1 });
    console.log("Accounts:");
    for (const d of all) console.log(`  ${d.role.padEnd(7)} ${d.active ? "" : "(inactive) "}${d.name} <${d.email}>`);
    console.log('\nTo promote one: node scripts/makeAdmin.js --email "that-email"');
    return;
  }

  const doctor = await Doctor.findOne({ email: email.trim().toLowerCase() });
  if (!doctor) throw new Error(`No account found for ${email}`);
  if (doctor.role === "admin") {
    console.log(`${doctor.name} is already an admin.`);
    return;
  }
  doctor.role = "admin";
  await doctor.save();
  console.log(`${doctor.name} <${doctor.email}> is now an admin. Sign out and sign in again.`);
}

main()
  .catch((err) => {
    console.error("Failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
