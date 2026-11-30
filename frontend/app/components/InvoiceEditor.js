"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Field, { inputClass } from "./Field";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { previewInvoice, toInput, toMinor } from "../lib/money";
import { ErrorNote, Loading } from "../components/State";

let nextKey = 1;
const newKey = () => `l${nextKey++}`;

function lineFromService(s) {
  return { key: newKey(), service: s._id, description: s.name, code: s.code || "", quantity: "1", unitPrice: toInput(s.price), discount: "", taxRate: String(s.taxRate || 0) };
}
const blankLine = () => ({ key: newKey(), service: "", description: "", code: "", quantity: "1", unitPrice: "", discount: "", taxRate: "0" });
function lineFromInvoice(l) {
  return { key: newKey(), service: l.service || "", description: l.description, code: l.code || "", quantity: String(l.quantity), unitPrice: toInput(l.unitPrice), discount: l.discount ? toInput(l.discount) : "", taxRate: String(l.taxRate || 0) };
}

// Turns what was typed into the numbers the server wants. Returns { lines } or { error }.
function parseLines(lines) {
  const out = [];
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (!l.description.trim()) return { error: `Item ${n}: add a description` };
    const quantity = Number(l.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Item ${n}: quantity must be a whole number` };
    const unitPrice = toMinor(l.unitPrice);
    if (unitPrice === null) return { error: `Item ${n}: enter a valid price` };
    const discount = l.discount === "" ? 0 : toMinor(l.discount);
    if (discount === null) return { error: `Item ${n}: enter a valid discount` };
    if (discount > quantity * unitPrice) return { error: `Item ${n}: the discount is more than the amount` };
    const taxRate = l.taxRate === "" ? 0 : Number(l.taxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return { error: `Item ${n}: the tax rate must be between 0 and 100` };
    out.push({ service: l.service || undefined, description: l.description.trim(), code: l.code || undefined, quantity, unitPrice, discount, taxRate });
  }
  return { lines: out };
}

// Create a new invoice, or edit a draft. `invoice` is the draft being edited (null when creating).
export default function InvoiceEditor({ invoice = null, initialPatient = "", appointment = "" }) {
  const router = useRouter();
  const fmt = useFormat();
  const { user } = useAuth();
  const billing = user?.clinic?.billing || {};

  const patientsFetcher = useCallback(() => api.getPatients(), []);
  const servicesFetcher = useCallback(() => api.getServices(), []);
  const patients = useLoad(patientsFetcher);
  const services = useLoad(servicesFetcher);

  const [patient, setPatient] = useState(invoice ? invoice.patient?._id || invoice.patient : initialPatient);
  const [lines, setLines] = useState(() => (invoice ? invoice.lines.map(lineFromInvoice) : []));
  const [notes, setNotes] = useState(invoice?.notes || "");
  const [interState, setInterState] = useState(Boolean(invoice?.interState));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [prefilled, setPrefilled] = useState(false);

  // A new invoice starts with the clinic's default service (usually "Consultation") once the price list has loaded
  const serviceList = services.data;
  if (!invoice && !prefilled && (serviceList || services.error)) {
    setPrefilled(true);
    const def = (serviceList || []).find((s) => s._id === billing.defaultService);
    setLines([def ? lineFromService(def) : blankLine()]);
  }

  const gstSplit = Boolean(billing.gstSplit);
  const parsed = useMemo(() => parseLines(lines), [lines]);
  const preview = useMemo(() => (parsed.lines ? previewInvoice(parsed.lines, { gstSplit, interState }) : null), [parsed, gstSplit, interState]);

  const setLine = (key, field, value) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [field]: value } : l)));

  async function save(issue) {
    setError("");
    if (!patient) return setError("Choose a patient");
    if (parsed.error) return setError(parsed.error);
    setBusy(issue ? "issue" : "draft");
    try {
      const payload = { lines: parsed.lines, notes, ...(gstSplit ? { interState } : {}), ...(issue ? { issue: true } : {}) };
      const saved = invoice
        ? await api.updateInvoice(invoice._id, payload)
        : await api.createInvoice({ ...payload, patient, ...(appointment ? { appointment } : {}) });
      router.push(`/billing/${saved._id}`);
    } catch (err) {
      setError(err.message);
      setBusy("");
    }
  }

  const taxLabel = billing.taxName || "Tax";

  return (
    <div className="px-10 py-8 space-y-6 max-w-5xl">
      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
        <Field label="Patient">
          <select required disabled={Boolean(invoice)} value={patient} onChange={(e) => setPatient(e.target.value)} className={inputClass}>
            <option value="">Select patient…</option>
            {(patients.data || []).map((p) => (
              <option key={p._id} value={p._id}>{p.name} · {p.phone}</option>
            ))}
          </select>
        </Field>
        <div className="flex items-end text-[13px] text-muted pb-2">
          {appointment || invoice?.appointment ? "Linked to the patient's appointment." : "Not linked to an appointment."}
        </div>
      </section>

      <section className="bg-card border border-line rounded-xl p-6">
        <div className="flex items-center justify-between mb-4 gap-4">
          <p className="font-display text-[18px] text-ink">Items</p>
          <div className="flex items-center gap-3">
            <select
              aria-label="Add from price list"
              value=""
              onChange={(e) => {
                const s = (serviceList || []).find((x) => x._id === e.target.value);
                if (s) setLines((ls) => [...ls, lineFromService(s)]);
              }}
              className="border border-line rounded-md px-3 py-1.5 text-sm bg-white"
            >
              <option value="">Add from price list…</option>
              {(serviceList || []).map((s) => (
                <option key={s._id} value={s._id}>{s.name} · {fmt.minor(s.price)}</option>
              ))}
            </select>
            <button type="button" onClick={() => setLines((ls) => [...ls, blankLine()])} className="text-sm text-teal underline">
              Add a blank line
            </button>
          </div>
        </div>

        {lines.length === 0 && <Loading />}
        <div className="space-y-3">
          {lines.map((l, i) => (
            <div key={l.key} className="grid grid-cols-12 gap-2 items-end">
              <Field label="Description" className="col-span-4">
                <input maxLength={200} value={l.description} onChange={(e) => setLine(l.key, "description", e.target.value)} className={inputClass} />
              </Field>
              <Field label="Qty" className="col-span-1">
                <input inputMode="numeric" value={l.quantity} onChange={(e) => setLine(l.key, "quantity", e.target.value)} className={inputClass} />
              </Field>
              <Field label="Price" className="col-span-2">
                <input inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(l.key, "unitPrice", e.target.value)} className={inputClass} />
              </Field>
              <Field label="Discount" className="col-span-2">
                <input inputMode="decimal" value={l.discount} onChange={(e) => setLine(l.key, "discount", e.target.value)} className={inputClass} placeholder="0.00" />
              </Field>
              <Field label={`${taxLabel} %`} className="col-span-1">
                <input inputMode="decimal" value={l.taxRate} onChange={(e) => setLine(l.key, "taxRate", e.target.value)} className={inputClass} />
              </Field>
              <div className="col-span-1 text-right text-sm font-mono text-ink pb-2">
                {preview ? fmt.minor(preview.rows[i]?.total ?? 0) : "–"}
              </div>
              <button
                type="button"
                aria-label={`Remove item ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                className="col-span-1 text-muted hover:text-clay text-xl pb-1 disabled:opacity-30"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-6">
        <div className="bg-card border border-line rounded-xl p-6 space-y-4">
          <Field label="Note on the invoice (optional)">
            <textarea rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
          </Field>
          {gstSplit && (
            <label className="flex items-center gap-2 text-sm text-ink-soft">
              <input type="checkbox" checked={interState} onChange={(e) => setInterState(e.target.checked)} />
              Patient is in another state (charge IGST instead of CGST + SGST)
            </label>
          )}
        </div>

        <div className="bg-card border border-line rounded-xl p-6 text-sm">
          {preview ? (
            <dl className="space-y-1.5">
              <Row label="Amount" value={fmt.minor(preview.gross)} />
              {preview.discount > 0 && <Row label="Discount" value={`− ${fmt.minor(preview.discount)}`} />}
              <Row label="Taxable value" value={fmt.minor(preview.taxable)} />
              {preview.tax > 0 && <Row label={taxLabel} value={fmt.minor(preview.tax)} />}
              <div className="border-t border-line pt-2 mt-2">
                <Row label="Total" value={fmt.minor(preview.total)} strong />
              </div>
            </dl>
          ) : (
            <p className="text-muted">{parsed.error}</p>
          )}
          <p className="text-[12px] text-muted mt-3">The final amounts are calculated again when you save.</p>
        </div>
      </section>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex items-center gap-3">
        <button type="button" disabled={Boolean(busy)} onClick={() => save(true)} className="bg-teal text-white text-sm font-medium rounded-md px-5 py-2.5 hover:bg-teal-deep disabled:opacity-60">
          {busy === "issue" ? "Issuing…" : "Save & issue invoice"}
        </button>
        <button type="button" disabled={Boolean(busy)} onClick={() => save(false)} className="text-sm text-ink-soft border border-line rounded-md px-5 py-2.5 hover:bg-card disabled:opacity-60">
          {busy === "draft" ? "Saving…" : "Save as draft"}
        </button>
        <p className="text-[12px] text-muted">An issued invoice gets its number and can no longer be edited.</p>
      </div>
    </div>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className={`flex justify-between ${strong ? "font-medium text-ink text-[15px]" : "text-ink-soft"}`}>
      <dt>{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  );
}
