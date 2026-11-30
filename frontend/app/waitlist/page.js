"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import BookingDialog from "../components/BookingDialog";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { doctorLabel, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { isBookable } from "../lib/permissions";
import { ErrorNote, Loading } from "../components/State";

const TABS = [
  { key: "", label: "Active" },
  { key: "booked", label: "Booked" },
  { key: "cancelled", label: "Removed" },
  { key: "expired", label: "Expired" },
];

export default function WaitlistPage() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const enabled = ready && Boolean(user);

  const [tab, setTab] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ patient: "", doctor: "", from: "", to: "", note: "" });
  const [saving, setSaving] = useState(false);
  const [booking, setBooking] = useState(null); // the entry being booked
  const [actionError, setActionError] = useState("");

  const fetcher = useCallback(() => api.getWaitlist(tab), [tab]);
  const list = useLoad(fetcher, enabled);
  const patients = useLoad(useCallback(() => api.getPatients(), []), enabled && showForm);
  const doctors = useLoad(useCallback(() => api.getDoctors(), []), enabled && showForm);

  async function add(e) {
    e.preventDefault();
    setSaving(true);
    setActionError("");
    try {
      await api.addToWaitlist({ ...form, doctor: form.doctor || undefined, note: form.note || undefined });
      setForm({ patient: "", doctor: "", from: "", to: "", note: "" });
      setShowForm(false);
      list.reload();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function close(entry, status) {
    setActionError("");
    try {
      await api.updateWaitlistEntry(entry._id, status);
      list.reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  if (!ready || !user) return null;
  const items = list.data || [];

  return (
    <div>
      <PageHeader
        eyebrow="WAITING LIST"
        title="Waiting list"
        description="Patients waiting for a slot. When an appointment is cancelled or moved, the oldest matching patient is messaged and can reply YES to take it."
        action={
          <button onClick={() => setShowForm((v) => !v)} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep">
            {showForm ? "Cancel" : "Add to waiting list"}
          </button>
        }
      />

      <div className="px-10 py-8">
        {(list.error || actionError) && (
          <ErrorNote className="mb-4">{list.error || actionError}</ErrorNote>
        )}

        {showForm && (
          <form onSubmit={add} className="bg-card border border-line rounded-xl p-6 mb-6 grid grid-cols-2 gap-4">
            <Field label="Patient">
              <select required value={form.patient} onChange={(e) => setForm({ ...form, patient: e.target.value })} className={inputClass}>
                <option value="">Select patient…</option>
                {(patients.data || []).map((p) => (
                  <option key={p._id} value={p._id}>{p.name} — {p.phone}</option>
                ))}
              </select>
            </Field>
            <Field label="Doctor (blank = any)">
              <select value={form.doctor} onChange={(e) => setForm({ ...form, doctor: e.target.value })} className={inputClass}>
                <option value="">Any doctor</option>
                {(doctors.data || []).filter((d) => isBookable(d)).map((d) => (
                  <option key={d._id} value={d._id}>{doctorLabel(d.name)}</option>
                ))}
              </select>
            </Field>
            <Field label="Can come from">
              <input required type="date" min={fmt.todayYmd()} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })} className={inputClass} />
            </Field>
            <Field label="Until">
              <input required type="date" min={form.from || fmt.todayYmd()} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Note (optional)" className="col-span-2">
              <input maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputClass} />
            </Field>
            <div className="col-span-2">
              <button type="submit" disabled={saving} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-60">
                {saving ? "Saving…" : "Add"}
              </button>
            </div>
          </form>
        )}

        <div className="flex gap-2 mb-6" role="group" aria-label="Filter">
          {TABS.map((x) => (
            <button
              key={x.key}
              onClick={() => setTab(x.key)}
              aria-pressed={tab === x.key}
              className={`text-[12px] font-medium rounded-full px-3 py-1.5 border ${tab === x.key ? "bg-ink text-white border-ink" : "text-ink-soft border-line hover:bg-card"}`}
            >
              {x.label}
            </button>
          ))}
        </div>

        {list.loading && <Loading />}
        {!list.loading && items.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">Nobody here</p>
            <p className="text-sm text-muted">Patients can also join from your online booking page.</p>
          </div>
        )}

        <div className="space-y-3">
          {items.map((w) => (
            <div key={w._id} className="bg-card border border-line rounded-xl px-6 py-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">
                  {w.patient?._id ? <Link href={`/patients/${w.patient._id}`} className="hover:text-teal-deep">{w.patient.name}</Link> : "Unknown patient"}
                  {w.source === "public" && <span className="ml-2 text-[10px] font-mono uppercase bg-sage-soft text-teal-deep rounded px-1.5 py-0.5">online</span>}
                  {w.patient?.messagingOptOut && <span className="ml-2 text-[10px] font-mono uppercase bg-clay-soft text-clay rounded px-1.5 py-0.5">opted out</span>}
                </p>
                <p className="text-[13px] text-muted">
                  {w.doctor ? doctorLabel(w.doctor.name) : "Any doctor"} · {w.fromDate === w.toDate ? w.fromDate : `${w.fromDate} to ${w.toDate}`}
                  {w.note ? ` · ${w.note}` : ""}
                </p>
                {w.status === "offered" && w.offer?.start && (
                  <p className="text-[12px] text-teal-deep mt-1">
                    Offered {fmt.dateTime(w.offer.start)} — waiting for a reply until {fmt.time(w.offer.expiresAt)}
                  </p>
                )}
              </div>
              {["waiting", "offered"].includes(w.status) && (
                <div className="flex gap-2 shrink-0">
                  <button onClick={() => setBooking(w)} className="text-[12px] font-medium text-teal-deep border border-teal rounded-md px-2.5 py-1 hover:bg-sage-soft">Book now</button>
                  <button onClick={() => close(w, "cancelled")} className="text-[12px] font-medium text-clay border border-clay rounded-md px-2.5 py-1 hover:bg-clay-soft">Remove</button>
                </div>
              )}
              {!["waiting", "offered"].includes(w.status) && (
                <span className="text-[11px] capitalize rounded-full bg-line text-muted px-2.5 py-1">{w.status}</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {booking && (
        <BookingDialog
          initialPatient={booking.patient?._id}
          initialDoctor={booking.doctor?._id || ""}
          initialDate={booking.fromDate < fmt.todayYmd() ? fmt.todayYmd() : booking.fromDate}
          onClose={() => setBooking(null)}
          onDone={async () => {
            const entry = booking;
            setBooking(null);
            await close(entry, "booked");
          }}
        />
      )}
    </div>
  );
}
