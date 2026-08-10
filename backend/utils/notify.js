const { sendWhatsAppText } = require("./whatsapp");
const { sendEmail } = require("./email");
const MessageLog = require("../models/MessageLog");

/**
 * Sends a notification to a patient via their preferred channel and logs the result.
 * Falls back to email if WhatsApp/SMS fails and the patient has an email on file.
 *
 * @param {Object} params
 * @param {Object} params.patient - Patient document (needs phone, email, preferredChannel)
 * @param {String} params.type - one of MessageLog.type enum
 * @param {String} params.textMessage - plain text content (used for WhatsApp/SMS)
 * @param {String} [params.emailSubject] - subject if falling back to email
 * @param {String} [params.emailHtml] - html body if falling back to email
 * @param {mongoose.Types.ObjectId} [params.appointmentId]
 */
async function notifyPatient({ patient, type, textMessage, emailSubject, emailHtml, appointmentId }) {
  const channel = patient.preferredChannel || "whatsapp";

  try {
    if (channel === "whatsapp") {
      const response = await sendWhatsAppText(patient.phone, textMessage);
      await MessageLog.create({
        patient: patient._id,
        appointment: appointmentId,
        type,
        channel: "whatsapp",
        status: "sent",
        content: textMessage,
        providerResponse: response,
      });
      return { success: true, channel: "whatsapp" };
    }

    if (channel === "email" && patient.email) {
      const response = await sendEmail({
        to: patient.email,
        subject: emailSubject || "Appointment Notification",
        html: emailHtml || `<p>${textMessage}</p>`,
      });
      await MessageLog.create({
        patient: patient._id,
        appointment: appointmentId,
        type,
        channel: "email",
        status: "sent",
        content: textMessage,
        providerResponse: response,
      });
      return { success: true, channel: "email" };
    }

    throw new Error(`No valid channel available for patient ${patient._id}`);
  } catch (err) {
    // Log failure, then attempt one fallback to email if we weren't already using it
    await MessageLog.create({
      patient: patient._id,
      appointment: appointmentId,
      type,
      channel,
      status: "failed",
      content: textMessage,
      errorMessage: err.message,
    });

    if (channel !== "email" && patient.email) {
      try {
        const response = await sendEmail({
          to: patient.email,
          subject: emailSubject || "Appointment Notification",
          html: emailHtml || `<p>${textMessage}</p>`,
        });
        await MessageLog.create({
          patient: patient._id,
          appointment: appointmentId,
          type,
          channel: "email",
          status: "sent",
          content: textMessage,
          providerResponse: response,
        });
        return { success: true, channel: "email", fallback: true };
      } catch (fallbackErr) {
        await MessageLog.create({
          patient: patient._id,
          appointment: appointmentId,
          type,
          channel: "email",
          status: "failed",
          content: textMessage,
          errorMessage: fallbackErr.message,
        });
      }
    }

    return { success: false, error: err.message };
  }
}

module.exports = { notifyPatient };
