"use client";

import { useCallback, useState } from "react";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { ErrorNote, Loading } from "../components/State";

const ENTITIES = ["", "patient", "appointment", "visit", "doctor", "clinic"];
const ACTIONS = ["", "view", "create", "update", "delete", "status_change", "reschedule", "login"];

export default function AuditPage() {
  const { user, ready, allowed } = useRequireRole("admin");
  const fmt = useFormat();
  const [filters, setFilters] = useState({ entity: "", action: "", from: "", to: "" });
  const [page, setPage] = useState(1);

  const fetcher = useCallback(() => api.getAuditLog({ ...filters, page, limit: 50 }), [filters, page]);
  const { data, error, loading } = useLoad(fetcher, ready && allowed);

  if (!ready || !user || !allowed) return null;

  const change = (key) => (e) => {
    setFilters({ ...filters, [key]: e.target.value });
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="ADMIN"
        title="Audit log"
        description="Who viewed or changed patient, appointment and visit records. Clinical content is never stored here."
      />

      <div className="px-10 py-8">
        <div className="flex flex-wrap items-end gap-3 mb-6">
          <Field label="Record type">
            <select value={filters.entity} onChange={change("entity")} className={inputClass}>
              {ENTITIES.map((x) => <option key={x} value={x}>{x || "All"}</option>)}
            </select>
          </Field>
          <Field label="Action">
            <select value={filters.action} onChange={change("action")} className={inputClass}>
              {ACTIONS.map((x) => <option key={x} value={x}>{x || "All"}</option>)}
            </select>
          </Field>
          <Field label="From">
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={change("from")} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={change("to")} className={inputClass} />
          </Field>
        </div>

        {loading && <Loading />}
        {error && <ErrorNote className="mb-4">{error}</ErrorNote>}

        {data && data.items.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No activity found</p>
            <p className="text-sm text-muted">Try widening the filters.</p>
          </div>
        )}

        {data && data.items.length > 0 && (
          <>
            <div className="bg-card border border-line rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-mono text-muted border-b border-line">
                    <th className="px-4 py-3">WHEN ({fmt.timezone})</th>
                    <th className="px-4 py-3">WHO</th>
                    <th className="px-4 py-3">ACTION</th>
                    <th className="px-4 py-3">RECORD</th>
                    <th className="px-4 py-3">DETAILS</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row._id} className="border-b border-line last:border-0">
                      <td className="px-4 py-2.5 font-mono text-[12px] text-ink-soft whitespace-nowrap">{fmt.dateTime(row.createdAt)}</td>
                      <td className="px-4 py-2.5 text-ink">{row.userName || "—"} <span className="text-muted text-[12px]">{row.userRole}</span></td>
                      <td className="px-4 py-2.5 text-ink-soft">{row.action}</td>
                      <td className="px-4 py-2.5 text-ink-soft capitalize">{row.entity}</td>
                      <td className="px-4 py-2.5 text-muted">{row.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between mt-4 text-[13px] text-muted">
              <span>{data.total} entries · page {data.page} of {Math.max(data.pages, 1)}</span>
              <div className="flex gap-2">
                <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="border border-line rounded-md px-3 py-1.5 text-ink-soft hover:bg-card disabled:opacity-40">Previous</button>
                <button disabled={page >= data.pages} onClick={() => setPage(page + 1)} className="border border-line rounded-md px-3 py-1.5 text-ink-soft hover:bg-card disabled:opacity-40">Next</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
