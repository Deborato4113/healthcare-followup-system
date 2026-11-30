// Text helpers shared by notifications and models.

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Doctor names are often stored as "Dr. Jane Doe" already; avoid "Dr. Dr. Jane Doe".
function formatDoctor(name) {
  const n = String(name || "").trim();
  if (!n) return "your doctor";
  return /^dr\.?\s/i.test(n) ? n : `Dr. ${n}`;
}

// Normalises a phone number to E.164.
// "98765 43210" -> "+919876543210" (10-digit numbers get the clinic's default country code)
// "00919876543210" / "919876543210" -> "+919876543210"
function normalizePhone(value, defaultCode) {
  if (typeof value !== "string") return value;
  let v = value.trim().replace(/[\s\-().]/g, "");
  if (!v) return v;

  const code = defaultCode || process.env.DEFAULT_COUNTRY_CODE || "+91";

  if (v.startsWith("00")) v = `+${v.slice(2)}`;
  if (v.startsWith("+")) return v;

  if (/^\d{10}$/.test(v)) return `${code}${v}`;
  if (/^\d{11,15}$/.test(v)) return `+${v}`;
  return v; // leave as-is; the model validator will reject it
}

const E164_RE = /^\+[1-9]\d{7,14}$/;

module.exports = { escapeHtml, formatDoctor, normalizePhone, E164_RE };
