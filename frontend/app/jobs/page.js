"use client";

import { useCallback, useState } from "react";
import PageHeader from "../components/PageHeader";
import Pager from "../components/Pager";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { ErrorNote, Loading } from "../components/State";

const STATUS_STYLES = {
  queued: "bg-line text-muted",
  running: "bg-sage-soft text-teal-deep",
  done: "bg-teal text-white",
  failed: "bg-clay-soft text-clay",
};

const kb = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export default function JobsPage() {
  const { user, ready, allowed } = useRequireRole("admin");
  const fmt = useFormat();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");

  const fetcher = useCallback(() => api.getJobs({ status, page, limit: 25 }), [status, page]);
  const { data, error: loadError, loading, reload } = useLoad(fetcher, ready && allowed);

  async function retry(id) {
    setError("");
    try {
      await api.retryJob(id);
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!ready || !user || !allowed) return null;
  const backups = data?.backups;

  return (
    <div>
      <PageHeader
        eyebrow="SYSTEM"
        title="Background jobs"
        description="Work the server does on its own: reminders, follow-ups, feedback requests, waiting-list offers and backups. Failed jobs are retried automatically, with longer waits each time."
        action={
          <button onClick={reload} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Refresh</button>
        }
      />
      <div className="px-10 py-8 space-y-6">
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-card border border-line rounded-xl p-5">
            <p className="font-mono text-[11px] text-muted mb-2">FAILED</p>
            <p className={`font-display text-[28px] leading-none ${data?.failed ? "text-clay" : "text-ink"}`}>{data ? data.failed : "–"}</p>
            <p className="text-[12px] text-muted mt-2">Gave up after all retries</p>
          </div>
          <div className="bg-card border border-line rounded-xl p-5 col-span-2">
            <p className="font-mono text-[11px] text-muted mb-2">BACKUPS</p>
            {!backups ? (
              <p className="text-sm text-muted">–</p>
            ) : !backups.scheduled ? (
              <p className="text-sm text-ink-soft">
                Automatic backups are <span className="font-medium text-clay">off</span>. Set <code className="font-mono text-[12px]">BACKUP_KEY</code> on the server to make an encrypted backup every night (see the README).
              </p>
            ) : backups.last ? (
              <p className="text-sm text-ink-soft">
                Last backup {fmt.dateTime(backups.last.at)}: <span className="font-mono text-[12px]">{backups.last.file}</span> · {kb(backups.last.bytes)} ·{" "}
                {backups.last.records} records
              </p>
            ) : (
              <p className="text-sm text-ink-soft">Nightly encrypted backups are on. None has finished yet.</p>
            )}
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          {["", "failed", "queued", "running", "done"].map((s) => (
            <button
              key={s || "all"}
              onClick={() => { setStatus(s); setPage(1); }}
              className={`text-[13px] border rounded-md px-3 py-1.5 capitalize ${status === s ? "bg-sage-soft border-teal text-teal-deep" : "border-line text-ink-soft hover:bg-card"}`}
            >
              {s || "All"}
            </button>
          ))}
        </div>

        {(loadError || error) && <ErrorNote>{loadError || error}</ErrorNote>}
        {loading && <Loading />}
        {data && data.items.length === 0 && <p className="text-sm text-muted">No jobs here yet. Scheduled work appears within half an hour of the server starting.</p>}

        {data && data.items.length > 0 && (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-left text-[12px] text-muted font-mono border-b border-line">
                <tr>
                  <th className="px-5 py-3 font-normal">JOB</th>
                  <th className="px-3 py-3 font-normal">QUEUED</th>
                  <th className="px-3 py-3 font-normal">FINISHED</th>
                  <th className="px-3 py-3 font-normal">TRIES</th>
                  <th className="px-5 py-3 font-normal">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((j) => (
                  <tr key={j._id} className="align-top">
                    <td className="px-5 py-3 text-ink">{j.label}</td>
                    <td className="px-3 py-3 text-ink-soft whitespace-nowrap">{fmt.dateTime(j.createdAt)}</td>
                    <td className="px-3 py-3 text-ink-soft whitespace-nowrap">{j.finishedAt ? fmt.dateTime(j.finishedAt) : j.status === "queued" && j.attempts ? `Retry ${fmt.time(j.runAt)}` : "–"}</td>
                    <td className="px-3 py-3 font-mono text-[12px] text-muted">{j.attempts}/{j.maxAttempts}</td>
                    <td className="px-5 py-3">
                      <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium capitalize ${STATUS_STYLES[j.status]}`}>{j.status}</span>
                      {j.lastError && j.status !== "done" && <p className="text-[12px] text-clay mt-1 max-w-sm whitespace-normal">{j.lastError}</p>}
                      {j.status === "failed" && (
                        <button onClick={() => retry(j._id)} className="block text-[12px] font-medium text-teal hover:text-teal-deep mt-1">Retry now</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} noun="jobs" />}
      </div>
    </div>
  );
}
