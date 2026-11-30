"use client";

import { useState } from "react";
import { useAuth } from "../lib/auth";
import { ErrorNote } from "./State";

// One-click entry to the demo clinic, as a role. Shown on the front page and the sign-in page of demo sites.
const ROLES = [
  { role: "admin", name: "Admin", who: "Meera, clinic manager", sees: "Everything: settings, team, reports, billing and the audit log." },
  { role: "doctor", name: "Doctor", who: "Dr. Rohan Mehta", sees: "Today's patients, visit notes, prescriptions and follow-ups." },
  { role: "receptionist", name: "Front desk", who: "Priya, receptionist", sees: "Bookings, arrivals, reminders, the waiting list and billing." },
  { role: "accountant", name: "Accounts", who: "Kabir, accountant", sees: "Bills, payments, revenue reports and exports." },
];

export default function DemoRoles({ compact = false }) {
  const { enterDemo } = useAuth();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");

  const enter = async (role) => {
    setBusy(role);
    setError("");
    try {
      await enterDemo(role);
    } catch (err) {
      setError(err.message);
      setBusy(null);
    }
  };

  return (
    <div>
      <div className={compact ? "grid gap-2" : "grid sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4"}>
        {ROLES.map((r) => (
          <button
            key={r.role}
            type="button"
            disabled={busy !== null}
            onClick={() => enter(r.role)}
            className={`group text-left bg-card border border-line rounded-xl hover:border-teal hover:shadow-md transition disabled:opacity-60 ${compact ? "px-4 py-3" : "p-5"}`}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-display text-[19px] text-ink group-hover:text-teal-deep">{r.name}</span>
              <span className="font-mono text-[11px] text-teal-deep shrink-0">{busy === r.role ? "Opening…" : "Enter →"}</span>
            </span>
            <span className="block text-[12px] text-muted mt-0.5">{r.who}</span>
            {!compact && <span className="block text-[13px] leading-relaxed text-ink-soft mt-3">{r.sees}</span>}
          </button>
        ))}
      </div>
      {busy && (
        <p role="status" className="text-[13px] text-muted mt-4">
          Getting the demo ready. The first visit can take up to a minute while the server wakes up. Please keep this page open.
        </p>
      )}
      {error && <ErrorNote className="mt-4" onRetry={() => setError("")}>{error}</ErrorNote>}
    </div>
  );
}
