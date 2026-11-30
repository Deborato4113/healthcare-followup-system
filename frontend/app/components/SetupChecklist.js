"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

// What each step from the server (GET /api/today -> setup.items) says and where it leads.
// Steps without a link are done in the server's .env file, which this screen cannot change.
const STEPS = {
  details: { title: "Add your clinic's phone and address", hint: "Printed on prescriptions and invoices.", href: "/settings", cta: "Open settings" },
  messaging: { title: "Set up email or WhatsApp", hint: "Reminders and follow-ups need one of them. Add the keys to backend/.env (see the README)." },
  services: { title: "Add your services and prices", hint: "Consultation, dressing, tests: invoices fill in from this list.", href: "/billing/services", cta: "Open price list" },
  team: { title: "Add your team", hint: "Doctors, receptionists and an accountant each get their own sign-in.", href: "/doctors", cta: "Open doctors" },
  patient: { title: "Add your first patient", hint: "One at a time, or import a whole CSV file.", href: "/patients", cta: "Open patients" },
  appointment: { title: "Book your first appointment", hint: "Then try Arrived, Done and Remind on this page.", href: "/appointments", cta: "Book one" },
  booking: { title: "Turn on your online booking page", hint: "Patients book themselves; share the link on your website or in messages.", href: "/settings#booking", cta: "Open booking settings" },
  twoFactor: { title: "Turn on two-step sign-in for yourself", hint: "Your account can see every patient record.", href: "/account", cta: "Open account" },
  backups: { title: "Turn on nightly backups", hint: "Set BACKUP_KEY in backend/.env and keep the passphrase somewhere safe (see the README)." },
};

const KEY = "clinic_setup_hidden";
const listeners = new Set();
const read = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
const subscribe = (cb) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const hide = () => {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* blocked: it will show again next visit */
  }
  listeners.forEach((cb) => cb());
};

// The "getting started" card for admins. Disappears by itself when everything is done, or when hidden.
// `folded`: starts as one line ("4 of 9 done · Show steps"), used on phones so the schedule stays near the top.
export default function SetupChecklist({ items, folded = false, className = "" }) {
  const hidden = useSyncExternalStore(subscribe, read, () => true);
  const [expanded, setExpanded] = useState(!folded);
  const known = (items || []).filter((i) => STEPS[i.key]);
  const done = known.filter((i) => i.done).length;
  if (hidden || known.length === 0 || done === known.length) return null;

  // Open steps first, finished ones last
  const ordered = [...known.filter((i) => !i.done), ...known.filter((i) => i.done)];

  return (
    <section aria-label="Getting started" className={`bg-card border border-line rounded-xl p-5 md:p-6 ${className}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-[20px] text-ink">Getting started</h2>
          <p className="text-[13px] text-muted mt-0.5">
            {done} of {known.length} done
            {folded && (
              <>
                {" · "}
                <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="text-teal-deep underline underline-offset-2">
                  {expanded ? "Hide steps" : "Show steps"}
                </button>
              </>
            )}
          </p>
        </div>
        <button type="button" onClick={hide} className="text-[12px] text-muted hover:text-ink underline shrink-0">
          Hide this
        </button>
      </div>
      <div className="h-1.5 bg-line rounded-full mt-3 mb-4 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={known.length} aria-valuenow={done} aria-label="Setup progress">
        <div className="h-full bg-teal rounded-full" style={{ width: `${(done / known.length) * 100}%` }} />
      </div>
      {expanded && (
      <ul className="divide-y divide-line">
        {ordered.map((item) => {
          const step = STEPS[item.key];
          return (
            <li key={item.key} className="py-3 flex items-start gap-3">
              <span
                aria-hidden="true"
                className={`mt-0.5 w-5 h-5 shrink-0 rounded-full border flex items-center justify-center text-[11px] ${item.done ? "bg-teal border-teal text-white" : "border-line text-transparent"}`}
              >
                ✓
              </span>
              <div className="flex-1 min-w-0">
                <p className={`text-sm ${item.done ? "text-muted line-through" : "text-ink font-medium"}`}>
                  {step.title}
                  <span className="sr-only">{item.done ? " (done)" : " (not done yet)"}</span>
                </p>
                {!item.done && <p className="text-[13px] text-muted mt-0.5">{step.hint}</p>}
              </div>
              {!item.done && step.href && (
                <Link href={step.href} className="text-[12px] font-medium text-teal-deep border border-teal rounded-md px-3 py-1.5 hover:bg-sage-soft shrink-0">
                  {step.cta}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      )}
    </section>
  );
}
