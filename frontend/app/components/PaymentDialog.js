"use client";

import { useState } from "react";
import Modal from "./Modal";
import Field, { inputClass } from "./Field";
import { api } from "../lib/api";
import { useFormat } from "../lib/format";
import { toInput, toMinor } from "../lib/money";
import { ErrorNote } from "../components/State";

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank", label: "Bank transfer / cheque" },
  { value: "insurance", label: "Insurance" },
  { value: "other", label: "Other" },
];

// Records money received at the clinic against an issued invoice.
export default function PaymentDialog({ invoice, onClose, onDone }) {
  const fmt = useFormat();
  const [amount, setAmount] = useState(toInput(invoice.balance));
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(fmt.todayYmd());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    const minor = toMinor(amount);
    if (!minor) return setError("Enter a valid amount");
    if (minor > invoice.balance) return setError(`The amount is more than the balance due (${fmt.minor(invoice.balance)})`);
    setBusy(true);
    setError("");
    try {
      await api.addPayment(invoice._id, { amount: minor, method, reference, receivedAt: date, note });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Record payment · ${invoice.number}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-ink-soft">Balance due: <span className="font-medium text-ink">{fmt.minor(invoice.balance)}</span></p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Amount received">
            <input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Method">
            <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputClass}>
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Date received">
            <input type="date" required max={fmt.todayYmd()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Reference (UPI ref, cheque no.)">
            <input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-3 pt-1">
          <button type="button" onClick={onClose} className="text-sm text-ink-soft px-4 py-2">Cancel</button>
          <button type="submit" disabled={busy} className="bg-teal text-white text-sm font-medium rounded-md px-5 py-2 hover:bg-teal-deep disabled:opacity-60">
            {busy ? "Saving…" : "Record payment"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
