"use client";

import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

const STATUS_LABELS = {
  scheduled: "Scheduled",
  confirmed: "Confirmed",
  completed: "Completed",
  "no-show": "No-show",
  cancelled: "Cancelled",
};

export default function AnalyticsPage() {
  const { user, ready } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (ready && user) load();
  }, [ready, user]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await api.getNoShowAnalytics();
      setData(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (ready && !user) {
    return (
      <div className="p-10">
        <p className="text-sm text-ink-soft">
          Please <a href="/login" className="text-teal underline">sign in</a> to view analytics.
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="CLINIC HEALTH" title="No-show analytics" description="How reminders are affecting attendance, across all recorded appointments." />

      <div className="px-10 py-8">
        {loading && <p className="text-sm text-muted">Loading analytics…</p>}
        {error && <p className="text-sm text-clay bg-clay-soft inline-block px-3 py-2 rounded-md mb-4">{error}</p>}

        {data && (
          <>
            <div className="grid grid-cols-3 gap-4 mb-8">
              <div className="bg-card border border-line rounded-xl p-6">
                <p className="font-mono text-[11px] text-muted mb-2">TOTAL APPOINTMENTS</p>
                <p className="font-display text-[40px] text-ink leading-none">{data.total}</p>
              </div>
              <div className="bg-card border border-line rounded-xl p-6">
                <p className="font-mono text-[11px] text-muted mb-2">NO-SHOW RATE</p>
                <p className="font-display text-[40px] text-clay leading-none">{data.noShowRatePercent}%</p>
              </div>
              <div className="bg-card border border-line rounded-xl p-6">
                <p className="font-mono text-[11px] text-muted mb-2">COMPLETED</p>
                <p className="font-display text-[40px] text-teal-deep leading-none">{data.summary.completed || 0}</p>
              </div>
            </div>

            <div className="bg-card border border-line rounded-xl p-6">
              <p className="font-mono text-[11px] text-muted mb-4">STATUS BREAKDOWN</p>
              <div className="space-y-3">
                {Object.entries(STATUS_LABELS).map(([key, label]) => {
                  const count = data.summary[key] || 0;
                  const pct = data.total > 0 ? (count / data.total) * 100 : 0;
                  return (
                    <div key={key} className="flex items-center gap-4">
                      <p className="text-[13px] text-ink-soft w-24 shrink-0">{label}</p>
                      <div className="flex-1 h-2 bg-paper rounded-full overflow-hidden">
                        <div
                          className="h-full bg-teal rounded-full transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="font-mono text-[12px] text-muted w-10 text-right">{count}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
