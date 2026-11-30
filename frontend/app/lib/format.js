"use client";

// Display helpers. Everything is shown in the CLINIC's timezone, no matter where the browser is,
// so staff and patients always see the same appointment times.

import { useMemo } from "react";
import { useAuth } from "./auth";

const DEFAULT_TZ = "Asia/Kolkata";

function makeFormatter(clinic) {
  const tz = clinic?.timezone || DEFAULT_TZ;
  let locale = clinic?.locale || "en-IN";
  try {
    new Intl.DateTimeFormat(locale);
  } catch {
    locale = "en";
  }

  const fmt = (opts) => new Intl.DateTimeFormat(locale, { timeZone: tz, ...opts });
  const timeFmt = fmt({ hour: "2-digit", minute: "2-digit" });
  const dateTimeFmt = fmt({ dateStyle: "medium", timeStyle: "short" });
  const dateFmt = fmt({ dateStyle: "medium" });
  const longDateFmt = fmt({ weekday: "long", day: "numeric", month: "long" });
  const partsFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  // { ymd: "YYYY-MM-DD", minutes: minutes since midnight, hhmm: "HH:mm" } of an instant in the clinic timezone
  function parts(value) {
    const p = Object.fromEntries(partsFmt.formatToParts(new Date(value)).map((x) => [x.type, x.value]));
    const hour = Number(p.hour) % 24;
    const minute = Number(p.minute);
    return {
      ymd: `${p.year}-${p.month}-${p.day}`,
      minutes: hour * 60 + minute,
      hhmm: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    };
  }

  return {
    timezone: tz,
    locale,
    time: (v) => timeFmt.format(new Date(v)),
    dateTime: (v) => dateTimeFmt.format(new Date(v)),
    date: (v) => dateFmt.format(new Date(v)),
    longDate: (v = new Date()) => longDateFmt.format(new Date(v)),
    parts,
    todayYmd: () => parts(new Date()).ymd,
    // "YYYY-MM-DDTHH:mm" for the current moment in the clinic timezone
    nowInput: () => {
      const p = parts(new Date());
      return `${p.ymd}T${p.hhmm}`;
    },
    money: (amount) => {
      try {
        return new Intl.NumberFormat(locale, { style: "currency", currency: clinic?.currency || "INR" }).format(amount);
      } catch {
        return String(amount);
      }
    },
    // Billing amounts are whole numbers of the smallest unit (paise / cents)
    minor: (minor) => {
      try {
        return new Intl.NumberFormat(locale, { style: "currency", currency: clinic?.currency || "INR" }).format((minor || 0) / 100);
      } catch {
        return String((minor || 0) / 100);
      }
    },
  };
}

export function useFormat() {
  const { user } = useAuth();
  const clinic = user?.clinic;
  return useMemo(() => makeFormatter(clinic), [clinic]);
}

// ---- Pure calendar-date helpers (work on "YYYY-MM-DD" strings, no timezone involved) ----

export function addDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ISO weekday: Monday = 1 ... Sunday = 7
export function isoWeekday(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return js === 0 ? 7 : js;
}

export function weekStart(ymd) {
  return addDays(ymd, -(isoWeekday(ymd) - 1));
}

export const WEEKDAYS = [
  { n: 1, short: "Mon", long: "Monday" },
  { n: 2, short: "Tue", long: "Tuesday" },
  { n: 3, short: "Wed", long: "Wednesday" },
  { n: 4, short: "Thu", long: "Thursday" },
  { n: 5, short: "Fri", long: "Friday" },
  { n: 6, short: "Sat", long: "Saturday" },
  { n: 7, short: "Sun", long: "Sunday" },
];

// "Dr. Jane Doe" stays as is; "Jane Doe" becomes "Dr. Jane Doe".
export function doctorLabel(name) {
  const n = (name || "").trim();
  if (!n) return "Doctor";
  return /^dr\.?\s/i.test(n) ? n : `Dr. ${n}`;
}

export function hhmmToMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// Age in whole years from a date of birth (ISO string) and today's "YYYY-MM-DD" in the clinic timezone.
export function ageFromDob(dob, todayYmd) {
  if (!dob) return null;
  const [by, bm, bd] = String(dob).slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = todayYmd.split("-").map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 ? age : null;
}
