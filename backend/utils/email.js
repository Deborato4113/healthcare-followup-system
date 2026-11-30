const { Resend } = require("resend");

let client = null;

// Created lazily so the key is read after dotenv has loaded, and so a missing key
// produces a clear error only when an email is actually attempted.
function getClient() {
  if (!process.env.RESEND_API_KEY) {
    throw new Error("Email is not configured (RESEND_API_KEY missing)");
  }
  if (!client) client = new Resend(process.env.RESEND_API_KEY);
  return client;
}

// Addresses on this reserved domain belong to the demo clinic's sample people and accounts: nothing is ever sent to them
const DEMO_EMAIL_RE = /@demo\.invalid$/i;

async function sendEmail({ to, subject, html }) {
  if ([].concat(to).some((address) => DEMO_EMAIL_RE.test(String(address).trim()))) return { demo: true, skipped: "demo address" };

  if (!process.env.RESEND_FROM_EMAIL) {
    throw new Error("Email is not configured (RESEND_FROM_EMAIL missing)");
  }

  const result = await getClient().emails.send({
    from: process.env.RESEND_FROM_EMAIL,
    to,
    subject,
    html,
  });

  if (result.error) {
    throw new Error(result.error.message || "Email send failed");
  }

  return result;
}

module.exports = { sendEmail };
