const Patient = require("../models/Patient");
const { normalizePhone } = require("./text");

// Turns rows of a spreadsheet into patient records, checking each one with the same rules as the
// "Add patient" form. Nothing is saved here.

// Column headings we understand (lower-case, spaces/punctuation ignored) -> field
const HEADINGS = {
  name: "name", fullname: "name", patientname: "name", patient: "name",
  phone: "phone", mobile: "phone", phonenumber: "phone", mobilenumber: "phone", contact: "phone", whatsapp: "phone",
  email: "email", emailaddress: "email", mail: "email",
  dob: "dob", dateofbirth: "dob", birthdate: "dob", birthday: "dob",
  gender: "gender", sex: "gender",
  bloodgroup: "bloodGroup", blood: "bloodGroup", bloodtype: "bloodGroup",
  allergies: "allergies", allergy: "allergies",
  medications: "currentMedications", currentmedications: "currentMedications", medicines: "currentMedications",
  notes: "notes", history: "notes", note: "notes",
  language: "language",
  preferredchannel: "preferredChannel", channel: "preferredChannel",
  optedout: "optedOut", donotmessage: "optedOut", unsubscribed: "optedOut", nomessages: "optedOut",
};
const key = (h) => String(h || "").toLowerCase().replace(/[^a-z]/g, "");

function mapHeadings(header) {
  const map = [];
  const unknown = [];
  header.forEach((h, idx) => {
    const field = HEADINGS[key(h)];
    if (field && !map.some((m) => m.field === field)) map.push({ idx, field });
    else if (String(h).trim()) unknown.push(String(h).trim());
  });
  return { map, unknown };
}

const YES = ["yes", "y", "true", "1"];
const NO = ["", "no", "n", "false", "0"];

// Accepts 2026-01-31, 31/01/2026, 31-01-2026 and 31.01.2026 (day first, as written in India and most
// of the world). Returns a Date (UTC midnight) or null.
function parseDob(value) {
  const v = String(value || "").trim();
  if (!v) return undefined;
  let y, m, d;
  let match = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) [, y, m, d] = match;
  else if ((match = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [, d, m, y] = match;
  else return null;
  const date = new Date(Date.UTC(+y, +m - 1, +d));
  if (date.getUTCFullYear() !== +y || date.getUTCMonth() !== +m - 1 || date.getUTCDate() !== +d) return null;
  if (date > new Date() || +y < 1900) return null;
  return date;
}

const list = (v) =>
  String(v || "")
    .split(/[;,|]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 50);

const GENDERS = { m: "male", male: "male", f: "female", female: "female", other: "other", o: "other", "": "unspecified", unspecified: "unspecified" };

/**
 * @returns {{ data?: object, errors: string[] }}
 */
function buildRow(cells, map, clinic) {
  const raw = {};
  for (const { idx, field } of map) raw[field] = String(cells[idx] ?? "").trim();
  const errors = [];
  const data = { clinic: clinic._id };

  data.name = raw.name;
  if (raw.phone) {
    try {
      data.phone = normalizePhone(raw.phone, clinic.defaultCountryCode);
    } catch {
      data.phone = raw.phone;
    }
  }
  data.email = raw.email;

  const dob = parseDob(raw.dob);
  if (dob === null) errors.push(`Date of birth "${raw.dob}" is not a date (use 31/01/1990 or 1990-01-31)`);
  else if (dob) data.dob = dob;

  if (raw.gender !== undefined) {
    const g = GENDERS[raw.gender.toLowerCase()];
    if (!g) errors.push(`Gender "${raw.gender}" is not one of male, female, other`);
    else data.gender = g;
  }
  if (raw.bloodGroup) data.bloodGroup = raw.bloodGroup.toUpperCase().replace(/\s/g, "").replace("VE", "");
  if (raw.allergies) data.allergies = list(raw.allergies);
  if (raw.currentMedications) data.currentMedications = list(raw.currentMedications);
  if (raw.notes) data.notes = raw.notes;
  if (raw.language) {
    const lang = { en: "en", english: "en", hi: "hi", hindi: "hi" }[raw.language.toLowerCase()];
    if (!lang) errors.push(`Language "${raw.language}" is not supported (en or hi)`);
    else data.language = lang;
  } else {
    data.language = clinic.settings?.defaultLanguage || "en";
  }
  if (raw.preferredChannel) data.preferredChannel = raw.preferredChannel.toLowerCase();
  if (raw.optedOut !== undefined) {
    const v = raw.optedOut.toLowerCase();
    if (YES.includes(v)) Object.assign(data, { messagingOptOut: true, optedOutAt: new Date(), optedOutVia: "staff" });
    else if (!NO.includes(v)) errors.push(`"Opted out" must be yes or no, not "${raw.optedOut}"`);
  }

  // The same checks as saving through the app
  const check = new Patient(data).validateSync();
  if (check) for (const e of Object.values(check.errors)) errors.push(friendlyError(e));

  return errors.length ? { errors } : { data, errors };
}

function friendlyError(e) {
  const field = { name: "Name", phone: "Phone", email: "Email", bloodGroup: "Blood group", preferredChannel: "Preferred channel", notes: "Notes" }[e.path] || e.path;
  if (e.kind === "required") return `${field} is missing`;
  if (e.kind === "enum") return `${field} "${e.value}" is not allowed`;
  if (e.kind === "maxlength") return `${field} is too long`;
  return e.message || `${field} is not valid`;
}

/**
 * Checks every row. Returns what would be imported and why the rest would not.
 * Duplicates: a phone number already in the clinic, or repeated in the file, is skipped.
 */
async function planImport(rows, clinic) {
  if (rows.length < 2) throw Object.assign(new Error("The file needs a heading row and at least one patient"), { status: 400 });
  const { map, unknown } = mapHeadings(rows[0]);
  const missing = ["name", "phone", "email"].filter((f) => !map.some((m) => m.field === f));
  if (missing.length) {
    throw Object.assign(new Error(`The file needs columns for: ${missing.join(", ")}. Download the template to see the headings.`), { status: 400 });
  }

  const ready = [];
  const problems = [];
  const seen = new Map();
  rows.slice(1).forEach((cells, i) => {
    const rowNo = i + 2; // as numbered in the spreadsheet, heading = row 1
    const { data, errors } = buildRow(cells, map, clinic);
    if (errors.length) return problems.push({ row: rowNo, kind: "error", message: errors.join("; ") });
    if (seen.has(data.phone)) {
      return problems.push({ row: rowNo, kind: "duplicate", message: `Same phone number as row ${seen.get(data.phone)}` });
    }
    seen.set(data.phone, rowNo);
    ready.push({ row: rowNo, data });
  });

  if (ready.length) {
    const existing = await Patient.find({ clinic: clinic._id, phone: { $in: ready.map((r) => r.data.phone) } }).select("phone name").lean();
    const byPhone = new Map(existing.map((p) => [p.phone, p.name]));
    for (let i = ready.length - 1; i >= 0; i--) {
      const name = byPhone.get(ready[i].data.phone);
      if (name) {
        problems.push({ row: ready[i].row, kind: "duplicate", message: `Already a patient (${name}) with this phone number` });
        ready.splice(i, 1);
      }
    }
  }
  problems.sort((a, b) => a.row - b.row);
  return { ready, problems, unknownColumns: unknown, columns: map.map((m) => m.field) };
}

module.exports = { planImport, buildRow, mapHeadings, parseDob };
