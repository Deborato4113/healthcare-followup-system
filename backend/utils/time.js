// Every clinic has its own timezone, and servers usually run in UTC, so "today", date filters and
// datetime-local inputs are always interpreted in the CLINIC's timezone (never the server's).

const { DateTime } = require("luxon");

const DEFAULT_TZ = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function isValidZone(tz) {
  return typeof tz === "string" && tz.length > 0 && DateTime.local().setZone(tz).isValid;
}

// Parses a date from the client.
// - "YYYY-MM-DDTHH:mm" (from <input type="datetime-local">) and "YYYY-MM-DD" are read in `tz`.
// - Strings with an explicit offset / "Z" are taken as-is.
// Returns a JS Date, or null if invalid.
function parseClinicDate(value, tz = DEFAULT_TZ) {
  if (value instanceof Date) return isNaN(value) ? null : value;
  if (typeof value !== "string" || !value.trim()) return null;

  const v = value.trim();
  let dt;
  if (DATE_ONLY.test(v) || LOCAL_DATETIME.test(v)) {
    dt = DateTime.fromISO(v, { zone: tz });
  } else if (HAS_ZONE.test(v)) {
    dt = DateTime.fromISO(v);
  } else {
    return null;
  }
  return dt.isValid ? dt.toJSDate() : null;
}

// Start/end (inclusive) of a calendar day in `tz`. `input` may be "YYYY-MM-DD", any parseable
// date string, a Date, or omitted for "today". Returns null if invalid.
function dayRange(input, tz = DEFAULT_TZ) {
  let dt;
  if (input === undefined || input === null || input === "") {
    dt = DateTime.now().setZone(tz);
  } else if (typeof input === "string" && DATE_ONLY.test(input)) {
    dt = DateTime.fromISO(input, { zone: tz });
  } else {
    const d = parseClinicDate(input, tz);
    if (!d) return null;
    dt = DateTime.fromJSDate(d, { zone: tz });
  }
  if (!dt.isValid) return null;
  return { start: dt.startOf("day").toJSDate(), end: dt.endOf("day").toJSDate() };
}

// "YYYY-MM-DD" of an instant as seen in `tz`
function ymdInZone(date, tz = DEFAULT_TZ) {
  return DateTime.fromJSDate(date, { zone: tz }).toISODate();
}

// Local hour (0-23) in `tz` right now
function currentHourInZone(tz = DEFAULT_TZ) {
  return DateTime.now().setZone(tz).hour;
}

function localeForCountry(country) {
  return country ? `en-${String(country).toUpperCase()}` : "en";
}

function formatDateTime(date, tz = DEFAULT_TZ, locale = "en-IN") {
  return DateTime.fromJSDate(new Date(date), { zone: tz })
    .setLocale(locale)
    .toLocaleString(DateTime.DATETIME_MED);
}

function formatDate(date, tz = DEFAULT_TZ, locale = "en-IN") {
  return DateTime.fromJSDate(new Date(date), { zone: tz })
    .setLocale(locale)
    .toLocaleString(DateTime.DATE_MED);
}

// Convenience for code that has a clinic document
function formatForClinic(date, clinic) {
  return formatDateTime(date, clinic?.timezone || DEFAULT_TZ, localeForCountry(clinic?.country));
}

module.exports = {
  DEFAULT_TZ,
  DAY_MS,
  isValidZone,
  parseClinicDate,
  dayRange,
  ymdInZone,
  currentHourInZone,
  localeForCountry,
  formatDateTime,
  formatDate,
  formatForClinic,
};
