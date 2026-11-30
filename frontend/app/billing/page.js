"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import PageHeader from "../components/PageHeader";
import InvoiceStatus from "../components/InvoiceStatus";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { doctorLabel, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import Pager from "../components/Pager";
import { Empty, ErrorNote, Loading } from "../components/State";
import { can } from "../lib/permissions";

const PAGE_SIZE = 25;

function Stat({ label, value, tone = "text-ink" }) {
  return (
    <div className="bg-card border border-line rounded-xl p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[28px] leading-none ${tone}`}>{value}</p>
    </div>
  );
}

const STATUS_FILTERS = ["outstanding", "paid", "draft", "void"];

// useSearchParams needs a Suspense boundary; the Today screen links here with ?status=outstanding
export default function BillingPage() {
  return (
    <Suspense fallback={<Loading what="invoices" className="px-4 md:px-10" />}>
      <Billing />
    </Suspense>
  );
}

function Billing() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const fromLink = useSearchParams().get("status");
  const [status, setStatus] = useState(STATUS_FILTERS.includes(fromLink) ? fromLink : "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(""); // the search that is applied (on Enter / button), so typing does not reload every letter

  const fetcher = useCallback(() => api.getInvoices({ status, from, to, q, page, limit: PAGE_SIZE }), [status, from, to, q, page]);
  const { data, error, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  if (!ready || !user) return null;
  const invoices = data?.invoices || [];
  const summary = data?.summary;

  return (
    <div>
      <PageHeader
        eyebrow="BILLING"
        title="Invoices"
        description="Bills for visits and treatments, payments received and what is still due."
        action={
          <div className="flex flex-wrap gap-2">
            {can(user.role, "billing.manage") && (
              <Link href="/reports" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Revenue reports</Link>
            )}
            <Link href="/billing/services" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Price list</Link>
            <Link href="/billing/new" className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep">New invoice</Link>
          </div>
        }
      />

      <div className="px-4 md:px-10 py-6 md:py-8 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-4">
          <Stat label="BILLED" value={summary ? fmt.minor(summary.billed) : "–"} />
          <Stat label="COLLECTED" value={summary ? fmt.minor(summary.paid) : "–"} tone="text-teal-deep" />
          <Stat label="STILL DUE" value={summary ? fmt.minor(summary.outstanding) : "–"} tone="text-clay" />
        </div>

        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(search.trim());
            setPage(1);
          }}
        >
          <Field label="Status">
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={inputClass}>
              <option value="">All</option>
              <option value="outstanding">Still due (unpaid or part paid)</option>
              <option value="paid">Paid</option>
              <option value="draft">Drafts</option>
              <option value="void">Void</option>
            </select>
          </Field>
          <Field label="From">
            <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={inputClass} />
          </Field>
          <Field label="Patient name or invoice no.">
            <input value={search} onChange={(e) => setSearch(e.target.value)} maxLength={60} className={inputClass} />
          </Field>
          <button type="submit" className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">Search</button>
        </form>

        {loading && <Loading what="invoices" />}
        <ErrorNote onRetry={error ? reload : undefined}>{error}</ErrorNote>
        {!loading && !error && invoices.length === 0 && (
          <Empty
            title={status || q || from || to ? "No invoices match" : "No invoices yet"}
            action={
              status || q || from || to ? (
                <button
                  onClick={() => {
                    setStatus("");
                    setFrom("");
                    setTo("");
                    setSearch("");
                    setQ("");
                    setPage(1);
                  }}
                  className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft"
                >
                  Clear filters
                </button>
              ) : (
                <Link href="/billing/new" className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">Create the first invoice</Link>
              )
            }
          >
            {status || q || from || to ? "Try other dates or another status." : "Create one with “New invoice”, or from a completed appointment."}
          </Empty>
        )}

        {invoices.length > 0 && (
          <>
            {/* Phones: one card per invoice */}
            <ul className="md:hidden space-y-3">
              {invoices.map((i) => (
                <li key={i._id} className="bg-card border border-line rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/billing/${i._id}`} className="text-teal-deep font-medium hover:underline">{i.number || "Draft"}</Link>
                      <p className="text-[13px] text-ink truncate">{i.patient?.name || i.snapshot?.patientName || "–"}</p>
                      <p className="text-[12px] text-muted">{fmt.date(i.issueDate || i.createdAt)}</p>
                    </div>
                    <InvoiceStatus status={i.status} />
                  </div>
                  <dl className="flex justify-between gap-4 mt-3 pt-3 border-t border-line text-sm">
                    <div>
                      <dt className="font-mono text-[10px] text-muted">TOTAL</dt>
                      <dd className="font-mono">{fmt.minor(i.total)}</dd>
                    </div>
                    <div className="text-right">
                      <dt className="font-mono text-[10px] text-muted">DUE</dt>
                      <dd className="font-mono">{["unpaid", "partial"].includes(i.status) ? fmt.minor(i.balance) : "–"}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>

            {/* Larger screens: the table */}
            <div className="hidden md:block bg-card border border-line rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="text-left text-[12px] text-muted font-mono border-b border-line">
                  <tr>
                    <th className="px-5 py-3 font-normal">INVOICE</th>
                    <th className="px-3 py-3 font-normal">PATIENT</th>
                    <th className="px-3 py-3 font-normal">DOCTOR</th>
                    <th className="px-3 py-3 font-normal text-right">TOTAL</th>
                    <th className="px-3 py-3 font-normal text-right">DUE</th>
                    <th className="px-5 py-3 font-normal">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {invoices.map((i) => (
                    <tr key={i._id} className="hover:bg-paper">
                      <td className="px-5 py-3">
                        <Link href={`/billing/${i._id}`} className="text-teal-deep font-medium hover:underline">{i.number || "Draft"}</Link>
                        <p className="text-[12px] text-muted">{fmt.date(i.issueDate || i.createdAt)}</p>
                      </td>
                      <td className="px-3 py-3 text-ink">{i.patient?.name || i.snapshot?.patientName || "–"}</td>
                      <td className="px-3 py-3 text-ink-soft">{i.doctor?.name ? doctorLabel(i.doctor.name) : i.snapshot?.doctorName || "–"}</td>
                      <td className="px-3 py-3 text-right font-mono">{fmt.minor(i.total)}</td>
                      <td className="px-3 py-3 text-right font-mono">{["unpaid", "partial"].includes(i.status) ? fmt.minor(i.balance) : "–"}</td>
                      <td className="px-5 py-3"><InvoiceStatus status={i.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {data && data.pages !== undefined && <Pager page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} noun="invoices" />}
      </div>
    </div>
  );
}
