const { Resend } = require("resend");

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendEmail({ to, subject, html }) {
  const result = await resend.emails.send({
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
