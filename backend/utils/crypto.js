const crypto = require("crypto");

// Encrypts small secrets (a clinic's Razorpay key) before they are stored in the database, so a leaked
// database backup alone does not reveal them. AES-256-GCM; the key comes from SECRETS_KEY, or from
// JWT_SECRET when SECRETS_KEY is not set. If you change that value later, stored secrets stop decrypting
// and the clinic has to enter them again in Settings.

function key() {
  const source = process.env.SECRETS_KEY || process.env.JWT_SECRET;
  if (!source) throw new Error("SECRETS_KEY (or JWT_SECRET) is not set");
  return crypto.createHash("sha256").update(source).digest();
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

// Returns the original text, or null when the value is missing, damaged or encrypted with another key.
function decrypt(stored) {
  if (typeof stored !== "string") return null;
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(parts[1], "base64"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

module.exports = { encrypt, decrypt };
