const crypto = require("crypto");
const MessageLog = require("../models/MessageLog");

// ---- Provider message ids ------------------------------------------------------------
// Each provider gives back an id when a message is accepted. We keep it so that the provider's
// later "delivered" / "read" / "failed" callbacks can be matched to the message we logged.
function extractMessageId(channel, response) {
  try {
    if (channel === "whatsapp") return response?.messages?.[0]?.id;
    if (channel === "sms") return response?.sid;
    if (channel === "email") return response?.data?.id || response?.id;
  } catch {
    /* fall through */
  }
  return undefined;
}

// ---- Status updates ------------------------------------------------------------------
// A message only moves forward: sent -> delivered -> read. Events can arrive late or twice, so the
// "from" list of each update is part of the query itself (atomic, no read-then-write race).
const ALLOWED_FROM = {
  delivered: ["sent", "failed"],
  read: ["sent", "delivered", "failed"],
  failed: ["sent"], // a delivered message cannot later fail
};

/**
 * Applies a delivery event to the logged message. Returns the updated log, or null when there is
 * nothing to change (unknown id, or the event would move the status backwards).
 */
async function recordDelivery({ providerMessageId, status, error }) {
  const from = ALLOWED_FROM[status];
  if (!providerMessageId || !from) return null;

  const set = { status };
  if (status === "delivered") set.deliveredAt = new Date();
  if (status === "read") set.readAt = new Date();
  if (status === "failed") set.errorMessage = String(error || "The provider reported that delivery failed").slice(0, 300);

  return MessageLog.findOneAndUpdate({ providerMessageId: String(providerMessageId), status: { $in: from } }, { $set: set }, { new: true });
}

// ---- Resend webhooks (Svix signatures) -------------------------------------------------
// Resend signs webhooks with Svix: HMAC-SHA256 over "<id>.<timestamp>.<body>" using the secret
// (base64, after the "whsec_" prefix). The header lists one or more "v1,<signature>" values.
const TOLERANCE_SECONDS = 5 * 60;

function verifySvix({ secret, id, timestamp, signature, rawBody, now = Date.now() }) {
  if (!secret || !id || !timestamp || !signature || !rawBody) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > TOLERANCE_SECONDS) return false;

  const key = Buffer.from(String(secret).replace(/^whsec_/, ""), "base64");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.`).update(rawBody).digest();

  return String(signature)
    .split(" ")
    .some((part) => {
      const [version, value] = part.split(",");
      if (version !== "v1" || !value) return false;
      const given = Buffer.from(value, "base64");
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
}

module.exports = { extractMessageId, recordDelivery, verifySvix };
