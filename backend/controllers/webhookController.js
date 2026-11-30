const crypto = require("crypto");
const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const Clinic = require("../models/Clinic");
const MessageLog = require("../models/MessageLog");
const { sendWhatsAppText } = require("../utils/whatsapp");
const { normalizePhone } = require("../utils/text");
const { parseCommand } = require("../utils/commands");
const { build, formatWhen } = require("../utils/messages");
const { bookingLink } = require("../utils/booking");
const { recordDelivery, verifySvix } = require("../utils/delivery");
const { notifyStaff, FRONT_DESK } = require("../utils/inbox");
const { findActiveOffer, acceptOffer, declineOffer, offerFreedSlot } = require("../utils/waitlist");

// GET /api/webhooks/whatsapp - Meta's one-time verification handshake
function verifyWebhook(req, res) {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && process.env.WHATSAPP_VERIFY_TOKEN && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(String(challenge));
  }
  return res.sendStatus(403);
}

// Checks Meta's X-Hub-Signature-256 header (HMAC-SHA256 of the raw body using the App Secret).
// Without WHATSAPP_APP_SECRET: allowed in development, refused in production.
function hasValidSignature(req) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";

  const header = req.get("x-hub-signature-256");
  if (!header || !req.rawBody) return false;

  const expected = `sha256=${crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex")}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Which appointment reply did the patient send? Returns "confirmed", "cancelled" or null (unclear / both).
function parseReply(text) {
  const cmd = parseCommand(text);
  if (cmd === "confirm") return "confirmed";
  if (cmd === "cancel") return "cancelled";
  return null;
}

// Sends a free-text answer (we are inside the patient's 24h service window) and logs it. Never throws.
async function answer(patient, appointment, content) {
  try {
    await sendWhatsAppText(patient.phone, content);
    await MessageLog.create({
      clinic: patient.clinic,
      patient: patient._id,
      appointment: appointment?._id,
      type: "reply_ack",
      channel: "whatsapp",
      status: "sent",
      content,
    });
  } catch (err) {
    console.error("[webhook] Could not send reply:", err.message);
  }
}

// Delivery receipts from Meta: value.statuses[] = [{ id, status: sent|delivered|read|failed, errors: [...] }]
async function handleWhatsAppStatuses(body) {
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      for (const st of change?.value?.statuses || []) {
        if (!["delivered", "read", "failed"].includes(st?.status)) continue; // "sent" is already what we logged
        const error = st.errors?.[0] ? [st.errors[0].title, st.errors[0].message].filter(Boolean).join(": ") : undefined;
        await reportDelivery({ providerMessageId: st.id, status: st.status, error });
      }
    }
  }
}

// Records a delivery event and alerts the front desk when a message did not arrive.
async function reportDelivery({ providerMessageId, status, error }) {
  const log = await recordDelivery({ providerMessageId, status, error });
  if (log && status === "failed") {
    const patient = await Patient.findOne({ _id: log.patient, clinic: log.clinic }).select("name");
    await notifyStaff(log.clinic, {
      type: "message_failed",
      title: `Message to ${patient?.name || "a patient"} was not delivered`,
      body: log.errorMessage,
      link: log.patient ? `/patients/${log.patient}` : "/messages",
      roles: FRONT_DESK,
      dedupeHours: 24,
    });
  }
  return log;
}

// POST /api/webhooks/whatsapp - incoming messages from patients
//
// Understood replies (English or Hindi): CONFIRM, CANCEL, RESCHEDULE, HELP, STOP, START,
// and YES / NO when the patient holds a waiting-list offer.
async function receiveWhatsAppMessage(req, res) {
  if (!hasValidSignature(req)) {
    console.warn("[webhook] Rejected request with missing/invalid signature");
    return res.sendStatus(401);
  }

  // Always 200 quickly so Meta doesn't retry; process after
  res.sendStatus(200);

  try {
    await handleWhatsAppStatuses(req.body);
  } catch (err) {
    console.error("[webhook] Error processing delivery status:", err.message);
  }

  try {
    const message = req.body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!message || message.type !== "text" || !message.text?.body) return;

    const fromPhone = normalizePhone(`+${message.from}`);
    const rawText = message.text.body.trim();

    // The same number can be a patient at several clinics sharing this WhatsApp line
    const patients = await Patient.find({ phone: fromPhone });
    if (patients.length === 0) {
      console.log(`[webhook] Message from unknown number ${fromPhone}`);
      return;
    }
    const patientIds = patients.map((p) => p._id);

    // The patient is answering a reminder, so prefer the nearest upcoming appointment that
    // actually had a reminder sent; fall back to the nearest upcoming one.
    const upcoming = { patient: { $in: patientIds }, status: { $in: ["scheduled", "confirmed"] }, scheduledAt: { $gte: new Date() } };
    const appointment =
      (await Appointment.findOne({ ...upcoming, reminder24hSentAt: { $ne: null } }).sort({ scheduledAt: 1 })) ||
      (await Appointment.findOne(upcoming).sort({ scheduledAt: 1 }));

    const offer = await findActiveOffer(patientIds);

    // The patient this message is "about": the offer's, else the appointment's, else the first record
    const aboutId = offer ? String(offer.patient) : appointment ? String(appointment.patient) : null;
    const patient = (aboutId && patients.find((p) => String(p._id) === aboutId)) || patients[0];
    const clinic = await Clinic.findById(patient.clinic);
    const lang = patient.language;
    const vars = { name: patient.name, clinic: clinic?.name || "the clinic", phone: clinic?.phone, link: clinic ? bookingLink(clinic) : "" };

    await MessageLog.create({
      clinic: patient.clinic,
      patient: patient._id,
      appointment: appointment?._id,
      type: "inbound_reply",
      channel: "whatsapp",
      status: "delivered",
      content: `Inbound reply: "${rawText.slice(0, 500).toLowerCase()}"`,
    });

    const cmd = parseCommand(rawText);
    if (!cmd) return;

    // ---- Consent --------------------------------------------------------------------
    if (cmd === "stop") {
      // Applies to this number at every clinic that shares the WhatsApp line
      await Patient.updateMany(
        { phone: fromPhone },
        { $set: { messagingOptOut: true, optedOutAt: new Date(), optedOutVia: "whatsapp" } }
      );
      await notifyStaff(patient.clinic, {
        type: "opt_out",
        title: `${patient.name} opted out of messages`,
        body: "They replied STOP on WhatsApp. No automated messages will be sent to them.",
        link: `/patients/${patient._id}`,
        roles: FRONT_DESK,
      });
      return answer(patient, appointment, build("optOut", lang, vars).text);
    }
    if (cmd === "start") {
      await Patient.updateMany(
        { phone: fromPhone },
        { $set: { messagingOptOut: false, consentGivenAt: new Date() }, $unset: { optedOutAt: 1, optedOutVia: 1 } }
      );
      return answer(patient, appointment, build("optIn", lang, vars).text);
    }

    // Opted-out patients only get answers to STOP/START above
    if (patient.messagingOptOut) return;

    if (cmd === "help") return answer(patient, appointment, build("help", lang, vars).text);
    if (cmd === "reschedule") return answer(patient, appointment, build("reschedule", lang, vars).text);

    // ---- Waiting-list offer ---------------------------------------------------------
    if (offer && (cmd === "yes" || cmd === "no")) {
      if (cmd === "no") {
        await declineOffer(offer, clinic);
        return answer(patient, appointment, build("offerDeclined", lang, vars).text);
      }
      const result = await acceptOffer(offer, clinic, patient);
      return answer(patient, appointment, build(result.ok ? "offerAccepted" : "offerTaken", lang, vars).text);
    }

    // ---- Appointment reply ----------------------------------------------------------
    const reply = cmd === "confirm" || cmd === "yes" ? "confirmed" : cmd === "cancel" ? "cancelled" : null;
    if (!appointment || !reply) return;

    if (reply === "confirmed") {
      appointment.status = "confirmed";
      appointment.confirmationResponse = "confirmed";
    } else {
      appointment.status = "cancelled";
      appointment.confirmationResponse = "cancelled";
      appointment.cancelReason = "Cancelled by patient via WhatsApp reply";
    }
    await appointment.save();
    console.log(`[webhook] Appointment ${appointment._id} ${reply} by ${patient.name}`);

    const when = formatWhen(appointment.scheduledAt, clinic, lang);
    await notifyStaff(patient.clinic, {
      type: "patient_reply",
      title: `${patient.name} ${reply === "confirmed" ? "confirmed" : "cancelled"} their appointment`,
      body: `${when} · via WhatsApp reply`,
      link: "/appointments",
      roles: FRONT_DESK,
    });
    await answer(patient, appointment, build(reply === "confirmed" ? "ackConfirmed" : "ackCancelled", lang, { ...vars, when }).text);

    // A cancellation frees the slot for someone on the waiting list
    if (reply === "cancelled" && clinic) {
      offerFreedSlot(clinic, appointment.doctor, appointment.scheduledAt, appointment.durationMinutes);
    }
  } catch (err) {
    console.error("[webhook] Error processing WhatsApp message:", err.message);
  }
}

// POST /api/webhooks/resend - delivery events for emails (Resend signs these with Svix)
// Set RESEND_WEBHOOK_SECRET (the "whsec_..." signing secret) and add this URL in Resend -> Webhooks with
// the events email.delivered, email.bounced and email.complained.
async function receiveResendEvent(req, res) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret && process.env.NODE_ENV === "production") return res.sendStatus(401);
  if (secret) {
    const ok = verifySvix({
      secret,
      id: req.get("svix-id"),
      timestamp: req.get("svix-timestamp"),
      signature: req.get("svix-signature"),
      rawBody: req.rawBody,
    });
    if (!ok) {
      console.warn("[webhook] Rejected Resend event with a missing/invalid signature");
      return res.sendStatus(401);
    }
  }
  res.sendStatus(200);

  try {
    const { type, data } = req.body || {};
    const id = data?.email_id;
    if (!id) return;
    if (type === "email.delivered") await reportDelivery({ providerMessageId: id, status: "delivered" });
    else if (type === "email.bounced") await reportDelivery({ providerMessageId: id, status: "failed", error: `Bounced${data?.bounce?.message ? `: ${data.bounce.message}` : ""}` });
    else if (type === "email.complained") {
      const log = await reportDelivery({ providerMessageId: id, status: "failed", error: "The recipient marked the email as spam" });
      // A spam complaint is a clear "stop": do not email this patient again
      if (log?.patient) {
        await Patient.updateOne(
          { _id: log.patient, clinic: log.clinic },
          { $set: { messagingOptOut: true, optedOutAt: new Date(), optedOutVia: "email" } }
        );
      }
    }
  } catch (err) {
    console.error("[webhook] Error processing Resend event:", err.message);
  }
}

module.exports = { verifyWebhook, receiveWhatsAppMessage, receiveResendEvent, hasValidSignature, parseReply };
