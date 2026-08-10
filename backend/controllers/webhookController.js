const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const MessageLog = require("../models/MessageLog");

// GET /api/webhooks/whatsapp - Meta's one-time verification handshake
function verifyWebhook(req, res) {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
}

// POST /api/webhooks/whatsapp - incoming messages from patients
async function receiveWhatsAppMessage(req, res) {
  try {
    // Always 200 immediately so Meta doesn't retry; process async after
    res.sendStatus(200);

    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const message = change?.value?.messages?.[0];

    if (!message || message.type !== "text") return;

    const fromPhone = `+${message.from}`;
    const text = message.text.body.trim().toLowerCase();

    const patient = await Patient.findOne({ phone: fromPhone });
    if (!patient) {
      console.log(`[webhook] Message from unknown number ${fromPhone}: "${text}"`);
      return;
    }

    // Find the patient's most recent upcoming appointment awaiting confirmation
    const appointment = await Appointment.findOne({
      patient: patient._id,
      status: { $in: ["scheduled", "confirmed"] },
      scheduledAt: { $gte: new Date() },
    }).sort({ scheduledAt: 1 });

    if (!appointment) {
      console.log(`[webhook] No pending appointment found for ${patient.name}`);
      return;
    }

    if (text.includes("confirm")) {
      appointment.status = "confirmed";
      appointment.confirmationResponse = "confirmed";
      await appointment.save();
      console.log(`[webhook] Appointment ${appointment._id} confirmed by ${patient.name}`);
    } else if (text.includes("cancel")) {
      appointment.status = "cancelled";
      appointment.confirmationResponse = "cancelled";
      appointment.cancelReason = "Cancelled by patient via WhatsApp reply";
      await appointment.save();
      console.log(`[webhook] Appointment ${appointment._id} cancelled by ${patient.name}`);
    }

    await MessageLog.create({
      patient: patient._id,
      appointment: appointment._id,
      type: "manual",
      channel: "whatsapp",
      status: "delivered",
      content: `Inbound reply: "${text}"`,
    });
  } catch (err) {
    console.error("[webhook] Error processing WhatsApp message:", err.message);
  }
}

module.exports = { verifyWebhook, receiveWhatsAppMessage };
