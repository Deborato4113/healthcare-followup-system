"use client";

import { useEffect, useState } from "react";
import PageHeader from "./components/PageHeader";
import StatusPill from "./components/StatusPill";
import { api } from "./lib/api";
import { useAuth } from "./lib/auth";

export default function TodayPage() {
  const { user, ready } = useAuth();
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState(null);

  useEffect(() => {
    if (ready && user) load();
  }, [ready, user]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api.getTodaysAppointments();
      setAppointments(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function markStatus(id, status) {
    setUpdatingId(id);
    try {
      await api.updateAppointmentStatus(id, status);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingId(null);
    }
  }

  if (ready && !user) {
    return (
      <div className="p-10">
        <p className="text-sm text-ink-soft">
          Please <a href="/login" className="text-teal underline">sign in</a> to view today's schedule.
        </p>
      </div>
    );
  }

  const now = new Date();
  const timeStr = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div>
      <PageHeader eyebrow={timeStr.toUpperCase()} title="Today's schedule" description="Every appointment booked for today, in order." />

      <div className="px-10 py-8">
        {loading && <p className="text-sm text-muted">Loading schedule…</p>}
        {error && <p className="text-sm text-clay bg-clay-soft inline-block px-3 py-2 rounded-md mb-4">{error}</p>}

        {!loading && appointments.length === 0 && !error && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">Nothing scheduled today</p>
            <p className="text-sm text-muted">New bookings for today will appear here automatically.</p>
          </div>
        )}

        <div className="space-y-3">
          {appointments.map((appt) => (
            <div
              key={appt._id}
              className="bg-card border border-line rounded-xl px-6 py-4 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-5 min-w-0">
                <div className="font-mono text-sm text-teal-deep w-16 shrink-0">
                  {new Date(appt.scheduledAt).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink truncate">{appt.patient?.name}</p>
                  <p className="text-[13px] text-muted truncate">
                    Dr. {appt.doctor?.name} · {appt.reason || "General visit"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <StatusPill status={appt.status} />
                {appt.status !== "completed" && appt.status !== "cancelled" && (
                  <div className="flex gap-2">
                    <button
                      disabled={updatingId === appt._id}
                      onClick={() => markStatus(appt._id, "completed")}
                      className="text-[12px] font-medium text-teal-deep border border-teal rounded-md px-2.5 py-1 hover:bg-sage-soft transition-colors disabled:opacity-50"
                    >
                      Mark done
                    </button>
                    <button
                      disabled={updatingId === appt._id}
                      onClick={() => markStatus(appt._id, "no-show")}
                      className="text-[12px] font-medium text-clay border border-clay rounded-md px-2.5 py-1 hover:bg-clay-soft transition-colors disabled:opacity-50"
                    >
                      No-show
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
