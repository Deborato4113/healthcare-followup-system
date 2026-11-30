"use client";

import { WEEKDAYS } from "../lib/format";

// Edits a weekly schedule: a list of { day: 1-7, start: "HH:mm", end: "HH:mm" }.
// A day can have several ranges (e.g. 09:00-13:00 and 14:00-17:00 for a lunch break); no ranges = closed.
export default function HoursEditor({ value, onChange }) {
  const rangesFor = (day) => value.filter((h) => h.day === day);

  function update(day, ranges) {
    const others = value.filter((h) => h.day !== day);
    onChange([...others, ...ranges.map((r) => ({ day, start: r.start, end: r.end }))].sort((a, b) => a.day - b.day));
  }

  return (
    <div className="space-y-2">
      {WEEKDAYS.map(({ n, long }) => {
        const ranges = rangesFor(n);
        const open = ranges.length > 0;
        return (
          <div key={n} className="flex items-start gap-3">
            <label className="flex items-center gap-2 w-32 shrink-0 pt-1.5 text-sm text-ink-soft">
              <input
                type="checkbox"
                checked={open}
                onChange={(e) => update(n, e.target.checked ? [{ start: "09:00", end: "17:00" }] : [])}
              />
              {long}
            </label>

            {open ? (
              <div className="space-y-1.5">
                {ranges.map((r, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="time"
                      aria-label={`${long} opens`}
                      value={r.start}
                      onChange={(e) => update(n, ranges.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))}
                      className="border border-line rounded-md px-2 py-1 text-sm"
                    />
                    <span className="text-muted text-sm">to</span>
                    <input
                      type="time"
                      aria-label={`${long} closes`}
                      value={r.end}
                      onChange={(e) => update(n, ranges.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
                      className="border border-line rounded-md px-2 py-1 text-sm"
                    />
                    {ranges.length > 1 && (
                      <button
                        type="button"
                        onClick={() => update(n, ranges.filter((_, j) => j !== i))}
                        className="text-[12px] text-clay hover:text-ink-soft"
                      >
                        Remove
                      </button>
                    )}
                    {i === ranges.length - 1 && (
                      <button
                        type="button"
                        onClick={() => update(n, [...ranges, { start: r.end, end: "18:00" }])}
                        className="text-[12px] text-teal hover:text-teal-deep"
                      >
                        + Add break / split
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted pt-1.5">Closed</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
