const test = require("node:test");
const assert = require("node:assert/strict");
const { DateTime } = require("luxon");
const { parseClinicDate, dayRange, ymdInZone, isValidZone, formatDateTime } = require("../utils/time");
const { normalizePhone, formatDoctor, escapeHtml, E164_RE } = require("../utils/text");
const { escapeRegex, pick, isObjectId, cleanStringList, HttpError } = require("../utils/http");
const { parseReply } = require("../controllers/webhookController");
const {
  validateWeeklyHours,
  effectiveHours,
  getDaySlots,
  checkBookable,
} = require("../utils/schedule");

const IST = "Asia/Kolkata";
const NY = "America/New_York";

// A Monday far in the future so "not in the past" never interferes
const MONDAY = DateTime.fromISO("2999-01-01", { zone: IST }).startOf("week").plus({ weeks: 1 }).toISODate();
const SUNDAY = DateTime.fromISO(MONDAY).plus({ days: 6 }).toISODate();
const weekdays = [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "09:00", end: "17:00" }));

test("datetime-local strings are read in the clinic's timezone", () => {
  assert.equal(parseClinicDate("2026-11-27T10:30", IST).toISOString(), "2026-11-27T05:00:00.000Z");
  assert.equal(parseClinicDate("2026-11-27T10:30", NY).toISOString(), "2026-11-27T15:30:00.000Z");
  assert.equal(parseClinicDate("2026-11-27T10:30:15", IST).toISOString(), "2026-11-27T05:00:15.000Z");
  assert.equal(parseClinicDate("2026-11-27T10:30:00Z", NY).toISOString(), "2026-11-27T10:30:00.000Z");
  assert.equal(parseClinicDate("2026-11-27T10:30:00+05:30", NY).toISOString(), "2026-11-27T05:00:00.000Z");
  assert.equal(parseClinicDate("nonsense", IST), null);
  assert.equal(parseClinicDate("27/11/2026", IST), null);
  assert.equal(parseClinicDate({}, IST), null);
});

test("daylight saving is handled per clinic timezone", () => {
  // New York clocks went forward on 8 March 2026
  assert.equal(parseClinicDate("2026-03-07T10:00", NY).toISOString(), "2026-03-07T15:00:00.000Z");
  assert.equal(parseClinicDate("2026-03-08T10:00", NY).toISOString(), "2026-03-08T14:00:00.000Z");
  const { start, end } = dayRange("2026-03-08", NY);
  assert.equal(Math.round((end - start + 1) / 3600e3), 23);
});

test("day range is correct regardless of server timezone", () => {
  const { start, end } = dayRange("2026-11-27", IST);
  assert.equal(start.toISOString(), "2026-11-26T18:30:00.000Z");
  assert.equal(end.toISOString(), "2026-11-27T18:29:59.999Z");
  // 23:00 UTC on the 26th is already the 27th in IST but still the 26th in New York
  assert.equal(ymdInZone(new Date("2026-11-26T23:00:00Z"), IST), "2026-11-27");
  assert.equal(ymdInZone(new Date("2026-11-26T23:00:00Z"), NY), "2026-11-26");
  assert.equal(dayRange("garbage", IST), null);
});

test("timezone validation and formatting", () => {
  assert.ok(isValidZone("Asia/Kolkata"));
  assert.ok(!isValidZone("Mars/Olympus"));
  assert.ok(!isValidZone(""));
  assert.match(formatDateTime("2026-11-27T05:00:00Z", IST, "en-IN"), /27 Nov 2026/);
});

test("phone normalisation uses the clinic's country code", () => {
  assert.equal(normalizePhone("98765 43210"), "+919876543210");
  assert.equal(normalizePhone("5551234567", "+1"), "+15551234567");
  assert.equal(normalizePhone("+91 98765-43210"), "+919876543210");
  assert.equal(normalizePhone("919876543210"), "+919876543210");
  assert.equal(normalizePhone("00919876543210"), "+919876543210");
  assert.ok(E164_RE.test("+919876543210"));
  assert.ok(!E164_RE.test("12345"));
});

test("doctor name is not double-prefixed", () => {
  assert.equal(formatDoctor("Dr. Jane Doe"), "Dr. Jane Doe");
  assert.equal(formatDoctor("dr jane"), "dr jane");
  assert.equal(formatDoctor("Jane Doe"), "Dr. Jane Doe");
});

test("escaping and input helpers", () => {
  assert.equal(escapeHtml(`<b onclick="x">&'`), "&lt;b onclick=&quot;x&quot;&gt;&amp;&#39;");
  assert.equal(escapeRegex("(a+)+$"), "\\(a\\+\\)\\+\\$");
  assert.deepEqual(pick({ a: 1, role: "admin", b: 2 }, ["a", "b"]), { a: 1, b: 2 });
  assert.ok(isObjectId("507f1f77bcf86cd799439011"));
  assert.ok(!isObjectId({ $ne: 1 }));
  assert.deepEqual(cleanStringList([" penicillin ", "", "dust"]), ["penicillin", "dust"]);
  assert.throws(() => cleanStringList("x"), HttpError);
  assert.throws(() => cleanStringList(Array(21).fill("a")), HttpError);
  assert.throws(() => cleanStringList([{ $gt: 1 }]), HttpError);
});

test("WhatsApp reply parsing", () => {
  assert.equal(parseReply("confirm"), "confirmed");
  assert.equal(parseReply("please cancel"), "cancelled");
  assert.equal(parseReply("cancel and confirm?"), null);
  assert.equal(parseReply("hello"), null);
  assert.equal(parseReply("unconfirmed"), null);
});

test("working hours validation", () => {
  assert.ok(validateWeeklyHours(weekdays).value);
  assert.ok(validateWeeklyHours([{ day: 1, start: "09:00", end: "13:00" }, { day: 1, start: "14:00", end: "18:00" }]).value);
  assert.ok(validateWeeklyHours([{ day: 8, start: "09:00", end: "17:00" }]).error);
  assert.ok(validateWeeklyHours([{ day: 1, start: "17:00", end: "09:00" }]).error);
  assert.ok(validateWeeklyHours([{ day: 1, start: "9:00", end: "17:00" }]).error);
  assert.ok(validateWeeklyHours([{ day: 1, start: "09:00", end: "13:00" }, { day: 1, start: "12:00", end: "15:00" }]).error);
  assert.ok(validateWeeklyHours("nope").error);
});

test("a doctor without a personal schedule follows the clinic hours", () => {
  const clinic = { settings: { workingHours: weekdays } };
  assert.equal(effectiveHours({ weeklyHours: [] }, clinic).length, 6);
  assert.deepEqual(effectiveHours({ weeklyHours: [{ day: 2, start: "10:00", end: "12:00" }] }, clinic), [
    { day: 2, start: "10:00", end: "12:00" },
  ]);
});

test("slot generation respects hours, lunch breaks, time off and bookings", () => {
  const hours = [
    { day: 1, start: "09:00", end: "11:00" },
    { day: 1, start: "14:00", end: "15:00" },
  ];
  const base = { ymd: MONDAY, tz: IST, hours, slotMinutes: 30 };

  const all = getDaySlots(base);
  assert.equal(all.length, 6); // 4 in the morning, 2 in the afternoon, nothing over lunch
  assert.ok(all.every((s) => s.available));

  const nineThirty = parseClinicDate(`${MONDAY}T09:30`, IST);
  const booked = [{ start: nineThirty, end: new Date(nineThirty.getTime() + 30 * 60000) }];
  const timeOff = [{ from: parseClinicDate(`${MONDAY}T14:00`, IST), to: parseClinicDate(`${MONDAY}T15:00`, IST) }];
  const slots = getDaySlots({ ...base, booked, timeOff });
  assert.equal(slots.find((s) => s.start === nineThirty.toISOString()).reason, "booked");
  assert.equal(slots.filter((s) => s.reason === "time-off").length, 2);
  assert.equal(slots.filter((s) => s.available).length, 3);

  assert.equal(getDaySlots({ ...base, ymd: SUNDAY }).length, 0); // closed on Sundays
  assert.ok(getDaySlots({ ...base, now: new Date("3000-01-01") }).every((s) => s.reason === "past"));
});

test("booking checks", () => {
  const common = { durationMinutes: 30, tz: IST, hours: weekdays };
  const at = (hhmm, ymd = MONDAY) => parseClinicDate(`${ymd}T${hhmm}`, IST);

  assert.equal(checkBookable({ ...common, start: at("10:00") }).ok, true);
  assert.equal(checkBookable({ ...common, start: at("08:30") }).message, "That time is outside the doctor's working hours");
  assert.equal(checkBookable({ ...common, start: at("16:45") }).ok, false); // would end after closing
  assert.equal(checkBookable({ ...common, start: at("16:30") }).ok, true); // ends exactly at closing
  assert.equal(checkBookable({ ...common, start: at("10:00", SUNDAY) }).ok, false);
  assert.equal(checkBookable({ ...common, start: parseClinicDate("2020-01-01T10:00", IST) }).status, 400);

  const booked = [{ start: at("10:00"), end: at("10:30") }];
  assert.equal(checkBookable({ ...common, start: at("10:00"), booked }).status, 409);
  assert.equal(checkBookable({ ...common, start: at("10:15"), booked }).status, 409); // overlaps
  assert.equal(checkBookable({ ...common, start: at("10:30"), booked }).ok, true); // back-to-back is fine

  const timeOff = [{ from: at("11:00"), to: at("13:00") }];
  assert.equal(checkBookable({ ...common, start: at("12:00"), timeOff }).status, 409);
});

test("the same wall-clock hours work in another timezone", () => {
  const start = parseClinicDate(`${MONDAY}T10:00`, NY);
  assert.equal(checkBookable({ start, durationMinutes: 30, tz: NY, hours: weekdays }).ok, true);
  // 10:00 New York is 20:30 in India - outside hours if interpreted in the wrong zone
  assert.equal(checkBookable({ start, durationMinutes: 30, tz: IST, hours: weekdays }).ok, false);
});
