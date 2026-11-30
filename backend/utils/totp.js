const crypto = require("crypto");

// Time-based one-time passwords (RFC 6238), as used by Google Authenticator, Microsoft Authenticator,
// Authy, 1Password and others: 6 digits, a new code every 30 seconds, HMAC-SHA1.
const DIGITS = 6;
const PERIOD = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  const clean = String(text).toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// 20 random bytes = 160 bits, the size RFC 4226 recommends
const generateSecret = () => base32Encode(crypto.randomBytes(20));

function hotp(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = mac[mac.length - 1] & 0xf;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(code).padStart(DIGITS, "0");
}

const stepAt = (time = Date.now()) => Math.floor(time / 1000 / PERIOD);

const totp = (secret, time = Date.now()) => hotp(secret, stepAt(time));

/**
 * Checks a code, allowing one step of clock drift either way. Returns the time step that matched
 * (so the caller can refuse the same code twice), or null.
 */
function verifyTotp(secret, code, { time = Date.now(), window = 1 } = {}) {
  const given = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(given) || !secret) return null;
  const now = stepAt(time);
  for (let i = -window; i <= window; i++) {
    const expected = hotp(secret, now + i);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) return now + i;
  }
  return null;
}

// The link an authenticator app reads from the QR code
function otpauthUrl({ secret, account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(PERIOD) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---- Recovery codes (for a lost phone) -------------------------------------------------
// Ten single-use codes like "k7f3-9xq2-mw4p". Only their hashes are stored.
function generateRecoveryCodes(count = 10) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o/1/l/i
  return Array.from({ length: count }, () => {
    const bytes = crypto.randomBytes(12);
    const raw = Array.from(bytes, (b) => chars[b % chars.length]).join("");
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  });
}

const normaliseRecoveryCode = (code) => String(code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const hashRecoveryCode = (code) => crypto.createHash("sha256").update(normaliseRecoveryCode(code)).digest("hex");

module.exports = {
  base32Encode,
  base32Decode,
  generateSecret,
  hotp,
  totp,
  verifyTotp,
  stepAt,
  otpauthUrl,
  generateRecoveryCodes,
  hashRecoveryCode,
  normaliseRecoveryCode,
};
