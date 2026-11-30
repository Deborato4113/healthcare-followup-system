// Minimal Razorpay client using the public REST API (no SDK needed).
// Each clinic uses its OWN Razorpay account: money goes straight to the clinic, never through us.

const crypto = require("crypto");
const { decrypt } = require("./crypto");

const API = "https://api.razorpay.com/v1";

// Decrypts a clinic's credentials. `clinic` must have been loaded with the secret fields selected.
// Returns null when online payments are off or not fully set up.
function credentialsFor(clinic) {
  const op = clinic?.billing?.onlinePayments;
  if (!op || !op.enabled || !op.keyId) return null;
  const keySecret = decrypt(op.keySecret);
  if (!keySecret) return null;
  return { keyId: op.keyId, keySecret, webhookSecret: decrypt(op.webhookSecret) || null };
}

async function call(creds, method, path, body) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error("Could not reach Razorpay. Please try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.description || `Razorpay request failed (${res.status})`);
  }
  return data;
}

const createOrder = (creds, { amount, currency, receipt, notes }) => call(creds, "POST", "/orders", { amount, currency, receipt, notes });
const fetchOrder = (creds, id) => call(creds, "GET", `/orders/${encodeURIComponent(id)}`);
const fetchPayment = (creds, id) => call(creds, "GET", `/payments/${encodeURIComponent(id)}`);
const capturePayment = (creds, id, amount, currency) => call(creds, "POST", `/payments/${encodeURIComponent(id)}/capture`, { amount, currency });

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Checkout returns razorpay_signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret)
function verifyCheckoutSignature(keySecret, orderId, paymentId, signature) {
  const expected = crypto.createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
  return safeEqualHex(expected, signature);
}

// Webhooks send X-Razorpay-Signature = HMAC_SHA256(raw body, webhook secret)
function verifyWebhookSignature(rawBody, webhookSecret, signature) {
  if (!rawBody || !webhookSecret) return false;
  const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  return safeEqualHex(expected, signature);
}

module.exports = {
  credentialsFor,
  createOrder,
  fetchOrder,
  fetchPayment,
  capturePayment,
  verifyCheckoutSignature,
  verifyWebhookSignature,
};
