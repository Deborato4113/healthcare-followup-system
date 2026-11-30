// Understands what a patient meant when they replied to us on WhatsApp, in English or Hindi
// (including Hindi written in English letters, which is how many people type it).
//
// parseCommand(text) -> "stop" | "start" | "confirm" | "cancel" | "yes" | "no" | "reschedule" | "help" | null

const WORD = "[\\p{L}\\p{N}\\p{M}]"; // Devanagari vowel signs are marks (\p{M}), so \b would split words wrongly

const escapeRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function has(text, words) {
  return words.some((w) => new RegExp(`(?<!${WORD})${escapeRe(w)}(?!${WORD})`, "u").test(text));
}

const WORDS = {
  stop: ["stop", "stop all", "unsubscribe", "optout", "opt out", "रोकें", "रोको", "बंद", "बंद करें", "band karo", "band"],
  start: ["start", "subscribe", "unstop", "शुरू", "शुरू करें", "shuru"],
  confirm: ["confirm", "confirmed", "पुष्टि", "पक्का", "pushti", "pakka"],
  cancel: ["cancel", "cancelled", "canceled", "रद्द", "रद्द करें", "radd", "radd karo"],
  yes: ["yes", "y", "yeah", "yep", "haan", "han", "ha", "हाँ", "हां", "जी हाँ", "जी हां"],
  no: ["no", "n", "nope", "nahi", "nahin", "नहीं", "ना"],
  reschedule: ["reschedule", "change time", "change appointment", "बदलें", "समय बदलें", "badlo", "samay badlo"],
  help: ["help", "menu", "options", "मदद", "madad", "?"],
};

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/[.!,;:"'’]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseCommand(input) {
  const text = normalize(input);
  if (!text) return null;
  const words = text.split(" ").length;

  // STOP / START only count in short messages ("please don't stop sending reminders" is not an opt-out)
  if (words <= 3 && has(text, WORDS.stop)) return "stop";
  if (words <= 3 && has(text, WORDS.start)) return "start";

  const wantsConfirm = has(text, WORDS.confirm);
  const wantsCancel = has(text, WORDS.cancel);
  if (wantsConfirm !== wantsCancel) return wantsConfirm ? "confirm" : "cancel";
  if (wantsConfirm && wantsCancel) return null; // contradictory

  if (has(text, WORDS.reschedule)) return "reschedule";
  if (words <= 3 && has(text, WORDS.yes)) return "yes";
  if (words <= 3 && has(text, WORDS.no)) return "no";
  if (words <= 2 && has(text, WORDS.help)) return "help";
  return null;
}

module.exports = { parseCommand };
