"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Pager from "../components/Pager";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { useFormat } from "../lib/format";
import { can } from "../lib/permissions";
import { useLoad } from "../lib/useLoad";
import { ErrorNote, Loading } from "../components/State";

const LIMIT = 25;
const TYPE_LABELS = {
  reminder_24h: "Reminder",
  followup: "Follow-up",
  manual: "Manual",
  booking_confirmation: "Booking confirmation",
  rescheduled: "Rescheduled",
  reply_ack: "Reply to patient",
  waitlist_offer: "Waiting-list offer",
  feedback_request: "Feedback request",
  invoice: "Invoice",
  payment_receipt: "Receipt",
};
const STATUS_STYLES = {
  sent: "bg-line text-muted",
  delivered: "bg-sage-soft text-teal-deep",
  read: "bg-teal text-white",
  failed: "bg-clay-soft text-clay",
  skipped: "bg-amber-soft text-amber",
};
const STATUS_HINT = {
  sent: "Accepted by the provider. No delivery receipt yet.",
  skipped: "Not sent: the patient opted out.",
};

function Stat({ label, value, tone = "text-ink", hint }) {
  return (
    <div className="bg-card border border-line rounded-xl p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[28px] leading-none ${tone}`}>{value}</p>
      {hint && <p className="text-[12px] text-muted mt-2">{hint}</p>}
    </div>
  );
}

export default function MessagesPage() {
  const { user, ready, allowed } = useRequireRole("admin", "receptionist", "staff");
  const fmt = useFormat();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ status: "", channel: "", type: "", from: "", to: "" });
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const enabled = ready && allowed;

  const listFetcher = useCallback(() => api.getMessages({ ...filters, page, limit: LIMIT }), [filters, page]);
  const summaryFetcher = useCallback(() => api.getMessageSummary({ from: filters.from, to: filters.to }), [filters.from, filters.to]);
  const list = useLoad(listFetcher, enabled);
  const summary = useLoad(summaryFetcher, enabled);

  function setFilter(key, value) {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  }

  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      await api.downloadExport("messages", filters);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  if (!ready || !user || !allowed) return null;
  const s = summary.data;
  const items = list.data?.items || [];

  return (
    <div>
      <PageHeader
        eyebrow="DELIVERY"
        title="Messages"
        description="Every reminder, confirmation and invoice sent to patients, and whether it arrived."
        action={
          can(user.role, "export.data") && (
            <button onClick={exportCsv} disabled={exporting} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft disabled:opacity-60">
              {exporting ? "Preparing…" : "Download (CSV)"}
            </button>
          )
        }
      />

      <div className="px-10 py-8 space-y-6">
        <div className="grid grid-cols-4 gap-4">
          <Stat label="SENT" value={s ? s.total : "–"} hint={filters.from || filters.to ? "In the chosen dates" : "Last 30 days"} />
          <Stat label="DELIVERED" value={s ? `${s.deliveredPercent}%` : "–"} tone="text-teal-deep" hint="Delivered or read" />
          <Stat label="READ" value={s ? `${s.readPercent}%` : "–"} tone="text-teal-deep" hint="WhatsApp read receipts" />
          <Stat label="FAILED" value={s ? `${s.failedPercent}%` : "–"} tone="text-clay" hint={s ? `${s.byStatus.failed} message(s)` : ""} />
        </div>
        <p className="text-[12px] text-muted -mt-3">
          WhatsApp reports delivered and read automatically. Email shows delivered or bounced once the Resend webhook is set up (see the README).
          SMS and email without a webhook stay at “Sent”.
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status">
            <select value={filters.status} onChange={(e) => setFilter("status", e.target.value)} className={inputClass}>
              <option value="">All</option>
              {Object.keys(STATUS_STYLES).map((k) => (
                <option key={k} value={k} className="capitalize">{k}</option>
              ))}
            </select>
          </Field>
          <Field label="Channel">
            <select value={filters.channel} onChange={(e) => setFilter("channel", e.target.value)} className={inputClass}>
              <option value="">All</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="sms">SMS</option>
            </select>
          </Field>
          <Field label="Type">
            <select value={filters.type} onChange={(e) => setFilter("type", e.target.value)} className={inputClass}>
              <option value="">All</option>
              {Object.entries(TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </Field>
          <Field label="From">
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilter("from", e.target.value)} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilter("to", e.target.value)} className={inputClass} />
          </Field>
        </div>

        {(list.error || summary.error || error) && <ErrorNote>{list.error || summary.error || error}</ErrorNote>}
        {list.loading && <Loading what="messages" />}
        {!list.loading && !list.error && items.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No messages found</p>
            <p className="text-sm text-muted">Reminders and confirmations appear here once they are sent.</p>
          </div>
        )}

        {items.length > 0 && (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-left text-[12px] text-muted font-mono border-b border-line">
                <tr>
                  <th className="px-5 py-3 font-normal">SENT</th>
                  <th className="px-3 py-3 font-normal">PATIENT</th>
                  <th className="px-3 py-3 font-normal">MESSAGE</th>
                  <th className="px-3 py-3 font-normal">CHANNEL</th>
                  <th className="px-5 py-3 font-normal">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((m) => (
                  <tr key={m._id} className="align-top">
                    <td className="px-5 py-3 text-ink-soft whitespace-nowrap">{fmt.dateTime(m.createdAt)}</td>
                    <td className="px-3 py-3">
                      {m.patient?._id ? (
                        <Link href={`/patients/${m.patient._id}`} className="text-teal-deep hover:underline">{m.patient.name}</Link>
                      ) : (
                        <span className="text-muted">–</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-ink-soft">{TYPE_LABELS[m.type] || m.type}</td>
                    <td className="px-3 py-3 text-ink-soft capitalize">{m.channel}</td>
                    <td className="px-5 py-3">
                      <span title={STATUS_HINT[m.status] || ""} className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium capitalize ${STATUS_STYLES[m.status] || "bg-line text-muted"}`}>
                        {m.status}
                      </span>
                      {m.status === "failed" && m.errorMessage && <p className="text-[12px] text-clay mt-1 max-w-xs whitespace-normal">{m.errorMessage}</p>}
                      {(m.status === "delivered" || m.status === "read") && (
                        <p className="text-[12px] text-muted mt-1">{fmt.time(m.readAt || m.deliveredAt || m.createdAt)}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {list.data && <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} limit={list.data.limit} onPage={setPage} noun="messages" />}
      </div>
    </div>
  );
}
