"use client";

import { useCallback } from "react";
import { api } from "../lib/api";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";

const REASONS = { past: "Already passed", "time-off": "Doctor unavailable", booked: "Already booked" };

// Shows a doctor's slots for one day; the person clicks a free slot.
// `value` / `onChange` use the slot's start time as an ISO string.
export default function SlotPicker({ doctorId, date, value, onChange }) {
  const fmt = useFormat();
  const enabled = Boolean(doctorId && date);
  const fetcher = useCallback(() => api.getAvailability(doctorId, date), [doctorId, date]);
  const { data, error, loading } = useLoad(fetcher, enabled);

  if (!enabled) return <p className="text-[13px] text-muted">Choose a doctor and a date to see free times.</p>;
  if (loading) return <p className="text-[13px] text-muted">Loading times…</p>;
  if (error) return <p role="alert" className="text-[13px] text-clay">{error}</p>;
  if (!data || data.slots.length === 0) {
    return <p className="text-[13px] text-muted">The doctor does not work on this day.</p>;
  }

  const free = data.slots.filter((s) => s.available).length;

  return (
    <div>
      <p className="text-[12px] text-muted mb-2">
        {free} free {free === 1 ? "time" : "times"} · {data.slotMinutes}-minute slots · {data.timezone}
      </p>
      <div className="flex flex-wrap gap-2" role="listbox" aria-label="Available times">
        {data.slots.map((s) => {
          const selected = value === s.start;
          return (
            <button
              key={s.start}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={!s.available}
              title={s.reason ? REASONS[s.reason] : "Available"}
              onClick={() => onChange(s.start)}
              className={`font-mono text-[12px] rounded-md px-2.5 py-1.5 border transition-colors ${
                selected
                  ? "bg-teal text-white border-teal"
                  : s.available
                    ? "border-line text-ink-soft hover:bg-sage-soft"
                    : "border-line text-muted/60 line-through cursor-not-allowed bg-paper"
              }`}
            >
              {fmt.time(s.start)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
