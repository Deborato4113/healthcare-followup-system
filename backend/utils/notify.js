const crypto = require("crypto");
const { sendWhatsAppText, sendWhatsAppTemplate } = require("./whatsapp");
const { sendSms } = require("./sms");
const { sendEmail } = require("./email");
const { escapeHtml } = require("./text");
const { build } = require("./messages");
const MessageLog = require("../models/MessageLog");
const { extractMessageId } = require("./delivery");
const { notifyStaff, FRONT_DESK } = require("./inbox");
const { isDemoClinic } = require("./demo");

// Optional approved WhatsApp template names, per message type (set in .env).
// For Hindi patients, <NAME>_HI is used when set (its language code comes from WHATSAPP_TEMPLATE_LANG_HI, default "hi").
const TEMPLATE_ENV = {
  reminder_24h: "WHATSAPP_TEMPLATE_REMINDER",
  followup: "WHATSAPP_TEMPLATE_FOLLOWUP",
  booking_confirmation: "WHATSAPP_TEMPLATE_BOOKING",
  waitlist_offer: "WHATSAPP_TEMPLATE_WAITLIST",
  feedback_request: "WHATSAPP_TEMPLATE_FEEDBACK",
};

function frontendUrl() {
  return (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "");
}

async function logMessage(fields) {
  try {
    await MessageLog.create(fields);
  } catch (err) {
    // Logging must never break message delivery
    console.error("[notify] Failed to write MessageLog:", err.message);
  }
}

function pickTemplate(type, language) {
  const key = TEMPLATE_ENV[type];
  if (!key) return null;
  if (language === "hi" && process.env[`${key}_HI`]) {
    return { name: process.env[`${key}_HI`], lang: process.env.WHATSAPP_TEMPLATE_LANG_HI || "hi" };
  }
  if (process.env[key]) return { name: process.env[key], lang: undefined };
  return null;
}

// Every email carries a one-click unsubscribe link (needed for patient consent).
async function unsubscribeFooter(patient) {
  if (!patient.unsubscribeToken && typeof patient.save === "function") {
    // Patients created before Phase 2 have no token yet
    try {
      patient.unsubscribeToken = crypto.randomBytes(16).toString("hex");
      await patient.save();
    } catch {
      return "";
    }
  }
  if (!patient.unsubscribeToken) return "";
  const label = build("unsubscribeFooter", patient.language, {}).text;
  const url = `${frontendUrl()}/unsubscribe/${patient.unsubscribeToken}`;
  return `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 8px"><p style="font-size:12px;color:#777"><a href="${escapeHtml(url)}" style="color:#777">${escapeHtml(label)}</a></p>`;
}

async function sendOnChannel(channel, { patient, type, textMessage, emailSubject, emailHtml, templateParams }) {
  if (channel === "whatsapp") {
    const template = pickTemplate(type, patient.language);
    if (template) {
      return sendWhatsAppTemplate(patient.phone, template.name, templateParams || [], template.lang);
    }
    return sendWhatsAppText(patient.phone, textMessage);
  }

  if (channel === "sms") {
    return sendSms(patient.phone, textMessage);
  }

  if (channel === "email") {
    if (!patient.email) throw new Error("Patient has no email on file");
    const body = emailHtml || `<p>${escapeHtml(textMessage)}</p>`;
    return sendEmail({
      to: patient.email,
      subject: emailSubject || "Appointment Notification",
      html: body + (await unsubscribeFooter(patient)),
    });
  }

  throw new Error(`Unsupported channel: ${channel}`);
}

/**
 * Sends a notification to a patient via their preferred channel and logs every attempt.
 * If that channel fails and the patient has an email, falls back to email once.
 * Patients who opted out of messages are skipped (logged as "skipped", reported as success so
 * that jobs do not keep retrying).
 *
 * @param {Object} params
 * @param {Object} params.patient - Patient document (needs phone, email, preferredChannel, language, messagingOptOut)
 * @param {String} params.type - one of MessageLog.type enum
 * @param {String} params.textMessage - plain text for WhatsApp/SMS
 * @param {String} [params.emailSubject]
 * @param {String} [params.emailHtml] - already-escaped HTML for email
 * @param {String[]} [params.templateParams] - ordered values for the WhatsApp template body
 * @param {String} [params.channel] - force "email" / "whatsapp" / "sms" instead of the patient's preferred channel
 * @param {mongoose.Types.ObjectId} [params.appointmentId]
 * @returns {Promise<{success: boolean, channel?: string, fallback?: boolean, skipped?: string, error?: string}>}
 */
async function notifyPatient({ patient, type, appointmentId, ...payload }) {
  // `channel` lets a caller force one channel (invoices always go by email: WhatsApp needs approved templates)
  const channel = payload.channel || patient.preferredChannel || "email";
  const base = { clinic: patient.clinic, patient: patient._id, appointment: appointmentId, type, content: payload.textMessage };

  if (patient.messagingOptOut) {
    await logMessage({ ...base, channel, status: "skipped", errorMessage: "Patient has opted out of messages" });
    return { success: true, skipped: "opted-out" };
  }

  // The demo clinic shows the whole flow (the message appears in the log) but nothing leaves the server
  if (await isDemoClinic(patient.clinic)) {
    await logMessage({ ...base, channel, status: "sent", providerResponse: { demo: true, note: "Demo clinic: not delivered" } });
    return { success: true, channel, demo: true };
  }

  let firstError;
  try {
    const response = await sendOnChannel(channel, { patient, type, ...payload });
    await logMessage({ ...base, channel, status: "sent", providerResponse: response, providerMessageId: extractMessageId(channel, response) });
    return { success: true, channel };
  } catch (err) {
    firstError = err;
    await logMessage({ ...base, channel, status: "failed", errorMessage: err.message });
  }

  if (channel !== "email" && patient.email) {
    try {
      const response = await sendOnChannel("email", { patient, type, ...payload });
      await logMessage({ ...base, channel: "email", status: "sent", providerResponse: response, providerMessageId: extractMessageId("email", response) });
      return { success: true, channel: "email", fallback: true };
    } catch (fallbackErr) {
      await logMessage({ ...base, channel: "email", status: "failed", errorMessage: fallbackErr.message });
    }
  }

  // Nothing got through on any channel: tell the front desk (the appointment will not be retried forever)
  if (type !== "inbound_reply" && type !== "reply_ack") {
    await notifyStaff(patient.clinic, {
      type: "message_failed",
      title: `Message to ${patient.name || "a patient"} could not be sent`,
      body: String(firstError.message).slice(0, 200),
      link: `/patients/${patient._id}`,
      roles: FRONT_DESK,
      dedupeHours: 24,
    });
  }
  return { success: false, error: firstError.message };
}

module.exports = { notifyPatient, frontendUrl };
