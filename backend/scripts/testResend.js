// Quick standalone test — confirms your Resend API key + from-email actually work
// before relying on it inside the cron jobs.
//
// Usage:
//   node scripts/testResend.js you@example.com
//
// Make sure .env has RESEND_API_KEY and RESEND_FROM_EMAIL set first.

require("dotenv").config();
const { sendEmail } = require("../utils/email");

async function main() {
  const to = process.argv[2];

  if (!to) {
    console.error("Usage: node scripts/testResend.js <recipient-email>");
    process.exit(1);
  }

  try {
    const result = await sendEmail({
      to,
      subject: "Test reminder — Healthcare Follow-up System",
      html: "<p>This is a test email confirming Resend is wired up correctly.</p>",
    });
    console.log("Success! Resend response:", result);
  } catch (err) {
    console.error("Failed to send:", err.message);
  }
}

main();
