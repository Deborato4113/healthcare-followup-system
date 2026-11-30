"use client";

import { useState } from "react";
import Modal from "./Modal";
import Field, { inputClass } from "./Field";
import { ErrorNote } from "../components/State";

// Asks for a short reason before a serious action (void an invoice, reverse a payment).
export default function ReasonDialog({ title, description, confirmLabel, onConfirm, onClose }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {description && <p className="text-sm text-ink-soft">{description}</p>}
        <Field label="Reason">
          <input required autoFocus maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-3 pt-1">
          <button type="button" onClick={onClose} className="text-sm text-ink-soft px-4 py-2">Cancel</button>
          <button type="submit" disabled={busy || !reason.trim()} className="bg-clay text-white text-sm font-medium rounded-md px-5 py-2 disabled:opacity-60">
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
