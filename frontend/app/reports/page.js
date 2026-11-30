"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { addDays, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { ErrorNote } from "../components/State";

const METHOD_LABELS = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank / cheque", online: "Online (Razorpay)", insurance: "Insurance", other: "Other" };

function Stat({ label, value, tone = "text-ink", hint }) {
  return (
    <div className="bg-card border border-line rounded-xl p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[26px] leading-none ${tone}`}>{value}</p>
      {hint && <p className="text-[12px] text-muted mt-2">{hint}</p>}
    </div>
  );
}

function Panel({ title, children, note }) {
  return (
    <section className="bg-card border border-line rounded-xl p-6">
      <h2 className="font-display text-[18px] text-ink mb-1">{title}</h2>
      {note && <p className="text-[12px] text-muted mb-3">{note}</p>}
      <div className={note ? "" : "mt-3"}>{children}</div>
    </section>
  );
}

// Billed vs collected, one pair of bars per day (or month). Plain markup, no chart library.
function Bars({ series, money }) {
  const max = Math.max(1, ...series.flatMap((s) => [s.billed, s.collected]));
  const label = (s) => `${s.date}: billed ${money(s.billed)}, collected ${money(s.collected)}`;
  return (
    <div>
      <div className="flex items-end gap-[3px] h-44" role="img" aria-label={`Billed and collected by ${series.length > 0 ? "period" : "day"}. ${series.map(label).join(". ")}`}>
        {series.map((s) => (
          <div key={s.date} className="flex-1 min-w-0 flex items-end gap-px h-full" title={label(s)}>
            <div className="flex-1 bg-teal/80 rounded-t-sm" style={{ height: `${(s.billed / max) * 100}%`, minHeight: s.billed ? 2 : 0 }} />
            <div className="flex-1 bg-clay/70 rounded-t-sm" style={{ height: `${(s.collected / max) * 100}%`, minHeight: s.collected ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-muted font-mono mt-2">
        <span>{series[0]?.date}</span>
        <span className="flex gap-4">
          <span><span className="inline-block w-2.5 h-2.5 bg-teal/80 mr-1.5 rounded-sm" />Billed</span>
          <span><span className="inline-block w-2.5 h-2.5 bg-clay/70 mr-1.5 rounded-sm" />Collected</span>
        </span>
        <span>{series[series.length - 1]?.date}</span>
      </div>
    </div>
  );
}

export default function ReportsPage() {
  const { user, ready, allowed } = useRequireRole("admin", "accountant");
  const fmt = useFormat();
  const today = fmt.todayYmd();
  const monthStart = `${today.slice(0, 7)}-01`;
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const fetcher = useCallback(() => api.getRevenueReport({ from, to }), [from, to]);
  const { data: r, error: loadError, loading } = useLoad(fetcher, ready && allowed);

  if (!ready || !user || !allowed) return null;

  const lastMonthEnd = addDays(monthStart, -1);
  const presets = [
    { label: "This month", from: monthStart, to: today },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { label: "Last 30 days", from: addDays(today, -29), to: today },
    { label: "This year", from: `${today.slice(0, 4)}-01-01`, to: today },
    ...(user.clinic.country === "IN"
      ? [{ label: "This financial year", from: `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`, to: today }]
      : []),
  ];

  async function exportRegister() {
    setExporting(true);
    setError("");
    try {
      await api.downloadInvoiceRegister({ from, to });
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const taxName = r?.taxName || "Tax";

  return (
    <div>
      <PageHeader
        eyebrow="FINANCE"
        title="Revenue reports"
        description="What you billed, what you collected and what is still to come in. Dates are in your clinic's timezone."
        action={
          <div className="flex gap-2">
            <Link href="/billing" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Invoices</Link>
            <button onClick={exportRegister} disabled={exporting} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft disabled:opacity-60">
              {exporting ? "Preparing…" : "Download invoice register (CSV)"}
            </button>
          </div>
        }
      />

      <div className="px-10 py-8 space-y-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From">
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-2 pb-0.5">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setFrom(p.from);
                  setTo(p.to);
                }}
                className={`text-[12px] border rounded-md px-3 py-2 ${from === p.from && to === p.to ? "bg-sage-soft border-teal text-teal-deep" : "border-line text-ink-soft hover:bg-card"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {(loadError || error) && <ErrorNote>{loadError || error}</ErrorNote>}
        {loading && <p className="text-sm text-muted">Working it out…</p>}

        {r && (
          <>
            <div className="grid grid-cols-4 gap-4">
              <Stat label="BILLED" value={fmt.minor(r.totals.billed)} hint={`${r.totals.invoices} invoice${r.totals.invoices === 1 ? "" : "s"}${r.totals.voided ? ` · ${r.totals.voided} voided` : ""}`} />
              <Stat label="COLLECTED" value={fmt.minor(r.totals.collected)} tone="text-teal-deep" hint={`${r.totals.payments} payment${r.totals.payments === 1 ? "" : "s"} received`} />
              <Stat label="STILL DUE (TODAY)" value={fmt.minor(r.totals.outstanding)} tone="text-clay" hint="All unpaid invoices, any date" />
              <Stat label="OVERDUE (TODAY)" value={fmt.minor(r.totals.overdue)} tone="text-clay" hint="Past their due date" />
            </div>

            <Panel title={r.bucket === "month" ? "Billed and collected by month" : "Billed and collected by day"} note="Billed counts invoices by their issue date; collected counts money by the day it was received.">
              <Bars series={r.series} money={fmt.minor} />
            </Panel>

            <div className="grid grid-cols-2 gap-6">
              <Panel title="By doctor" note="Invoice totals by the doctor who saw the patient.">
                <Table
                  empty="No invoices in this range."
                  head={["Doctor", "Invoices", "Billed"]}
                  rows={r.byDoctor.map((d) => [d.doctor, d.invoices, fmt.minor(d.billed)])}
                />
              </Panel>
              <Panel title="How patients paid" note="Money received in this range.">
                <Table
                  empty="No payments in this range."
                  head={["Method", "Payments", "Amount"]}
                  rows={r.byMethod.map((m) => [METHOD_LABELS[m.method] || m.method, m.payments, fmt.minor(m.amount)])}
                />
              </Panel>
              <Panel title="Top services" note="Before tax, after discounts.">
                <Table
                  empty="No invoices in this range."
                  head={["Service", "Qty", "Amount"]}
                  rows={r.byService.map((s) => [s.description, s.quantity, fmt.minor(s.amount)])}
                />
              </Panel>
              <Panel title="Money still to collect" note="Unpaid balances by how old the invoice is.">
                <Table
                  head={["Age", "Amount"]}
                  rows={[
                    ["0 to 30 days", fmt.minor(r.aging.current)],
                    ["31 to 60 days", fmt.minor(r.aging.d31to60)],
                    ["61 to 90 days", fmt.minor(r.aging.d61to90)],
                    ["Over 90 days", fmt.minor(r.aging.over90)],
                  ]}
                />
                {r.topOutstanding.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-line">
                    <p className="font-mono text-[11px] text-muted mb-2">LARGEST BALANCES</p>
                    {r.topOutstanding.map((i) => (
                      <p key={i._id} className="flex justify-between text-sm py-0.5">
                        <Link href={`/billing/${i._id}`} className="text-teal-deep hover:underline">{i.number} · {i.patientName}</Link>
                        <span className="font-mono">{fmt.minor(i.balance)}</span>
                      </p>
                    ))}
                  </div>
                )}
              </Panel>
            </div>

            {r.taxSummary.totals.tax > 0 && (
              <Panel title={`${taxName} collected`} note="From invoices issued in this range, for your tax return. Voided invoices are not included.">
                <Table
                  head={["Rate", "Taxable value", ...(r.gstSplit ? ["CGST", "SGST", "IGST"] : [taxName])]}
                  rows={[
                    ...r.taxSummary.rows.map((t) => [`${t.rate}%`, fmt.minor(t.taxable), ...(r.gstSplit ? [fmt.minor(t.cgst), fmt.minor(t.sgst), fmt.minor(t.igst)] : [fmt.minor(t.tax)])]),
                    ["Total", fmt.minor(r.taxSummary.totals.taxable), ...(r.gstSplit ? [fmt.minor(r.taxSummary.totals.cgst), fmt.minor(r.taxSummary.totals.sgst), fmt.minor(r.taxSummary.totals.igst)] : [fmt.minor(r.taxSummary.totals.tax)])],
                  ]}
                  boldLast
                />
              </Panel>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Table({ head, rows, empty, boldLast }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-[11px] text-muted font-mono border-b border-line">
        <tr>
          {head.map((h, i) => (
            <th key={h} className={`py-2 font-normal ${i === 0 ? "text-left" : "text-right"}`}>{h.toUpperCase()}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map((row, ri) => (
          <tr key={ri} className={boldLast && ri === rows.length - 1 ? "font-medium" : ""}>
            {row.map((c, i) => (
              <td key={i} className={`py-2 ${i === 0 ? "text-ink" : "text-right font-mono"}`}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
