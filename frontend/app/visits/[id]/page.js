"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import PageHeader from "../../components/PageHeader";
import BookingDialog from "../../components/BookingDialog";
import Field, { inputClass } from "../../components/Field";
import { api } from "../../lib/api";
import { useRequireRole } from "../../lib/auth";
import { ageFromDob, doctorLabel, useFormat } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { ErrorNote, Loading } from "../../components/State";

const VITALS = [
  { key: "bpSystolic", label: "BP systolic", unit: "mmHg" },
  { key: "bpDiastolic", label: "BP diastolic", unit: "mmHg" },
  { key: "pulse", label: "Pulse", unit: "bpm" },
  { key: "temperatureC", label: "Temp", unit: "°C" },
  { key: "spo2", label: "SpO₂", unit: "%" },
  { key: "weightKg", label: "Weight", unit: "kg" },
  { key: "heightCm", label: "Height", unit: "cm" },
];
const emptyRx = { drug: "", dose: "", frequency: "", duration: "", instructions: "" };

function VisitEditor({ visit, clinic, onSaved }) {
  const router = useRouter();
  const fmt = useFormat();
  const [vitals, setVitals] = useState(() =>
    Object.fromEntries(VITALS.map((v) => [v.key, visit.vitals?.[v.key] ?? ""]))
  );
  const [text, setText] = useState({
    complaint: visit.complaint || "",
    diagnosis: visit.diagnosis || "",
    notes: visit.notes || "",
    advice: visit.advice || "",
  });
  const [rx, setRx] = useState(() => (visit.prescriptions?.length ? visit.prescriptions.map((r) => ({ ...emptyRx, ...r })) : [{ ...emptyRx }]));
  const [followUp, setFollowUp] = useState(visit.followUpDate ? fmt.parts(visit.followUpDate).ymd : "");
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [booking, setBooking] = useState(false);

  const patient = visit.patient || {};
  const doctor = visit.doctor || {};

  const payload = (complete) => ({
    vitals,
    ...text,
    prescriptions: rx.filter((r) => r.drug.trim()),
    followUpDate: followUp || null,
    completeAppointment: complete,
  });

  async function save(complete = false) {
    setSaving(complete ? "complete" : "save");
    setError("");
    try {
      await api.updateVisit(visit._id, payload(complete));
      setSavedAt(fmt.time(new Date()));
      onSaved?.();
      if (complete) router.push("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving("");
    }
  }

  const setRxField = (i, key, value) => setRx(rx.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  const filledRx = rx.filter((r) => r.drug.trim());

  return (
    <>
      {/* ---- Editor (hidden when printing) ---- */}
      <div className="px-10 py-8 space-y-6 print:hidden">
        <div className="bg-card border border-line rounded-xl p-5 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <span><span className="text-muted">Patient </span><Link href={`/patients/${patient._id}`} className="text-teal-deep font-medium">{patient.name}</Link></span>
          <span><span className="text-muted">Doctor </span>{doctorLabel(doctor.name)}</span>
          <span><span className="text-muted">Date </span>{fmt.dateTime(visit.visitDate)}</span>
          {patient.bloodGroup && <span><span className="text-muted">Blood group </span>{patient.bloodGroup}</span>}
        </div>

        {(patient.allergies?.length > 0 || patient.currentMedications?.length > 0) && (
          <div className="bg-clay-soft rounded-xl px-5 py-3 text-[13px] space-y-1">
            {patient.allergies?.length > 0 && <p><strong className="text-clay">Allergies:</strong> {patient.allergies.join(", ")}</p>}
            {patient.currentMedications?.length > 0 && <p><strong className="text-ink-soft">Current medications:</strong> {patient.currentMedications.join(", ")}</p>}
          </div>
        )}

        <section className="bg-card border border-line rounded-xl p-6">
          <p className="font-mono text-[11px] text-muted mb-3">VITALS</p>
          <div className="grid grid-cols-7 gap-3">
            {VITALS.map((v) => (
              <Field key={v.key} label={`${v.label} (${v.unit})`}>
                <input
                  type="number"
                  step="any"
                  value={vitals[v.key]}
                  onChange={(e) => setVitals({ ...vitals, [v.key]: e.target.value })}
                  className={inputClass}
                />
              </Field>
            ))}
          </div>
        </section>

        <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
          <Field label="Chief complaint">
            <textarea rows={3} value={text.complaint} onChange={(e) => setText({ ...text, complaint: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Diagnosis">
            <textarea rows={3} value={text.diagnosis} onChange={(e) => setText({ ...text, diagnosis: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Clinical notes (private — not printed)" className="col-span-2">
            <textarea rows={4} value={text.notes} onChange={(e) => setText({ ...text, notes: e.target.value })} className={inputClass} />
          </Field>
        </section>

        <section className="bg-card border border-line rounded-xl p-6">
          <p className="font-mono text-[11px] text-muted mb-3">PRESCRIPTION</p>
          <div className="space-y-2">
            {rx.map((r, i) => (
              <div key={i} className="grid grid-cols-[2fr_1fr_1fr_1fr_2fr_auto] gap-2 items-center">
                <input aria-label="Medicine" placeholder="Medicine" value={r.drug} onChange={(e) => setRxField(i, "drug", e.target.value)} className={inputClass} />
                <input aria-label="Dose" placeholder="Dose" value={r.dose} onChange={(e) => setRxField(i, "dose", e.target.value)} className={inputClass} />
                <input aria-label="Frequency" placeholder="1-0-1" value={r.frequency} onChange={(e) => setRxField(i, "frequency", e.target.value)} className={inputClass} />
                <input aria-label="Duration" placeholder="5 days" value={r.duration} onChange={(e) => setRxField(i, "duration", e.target.value)} className={inputClass} />
                <input aria-label="Instructions" placeholder="After food" value={r.instructions} onChange={(e) => setRxField(i, "instructions", e.target.value)} className={inputClass} />
                <button type="button" onClick={() => setRx(rx.length > 1 ? rx.filter((_, j) => j !== i) : [{ ...emptyRx }])} className="text-clay text-[12px] px-1" aria-label="Remove medicine">✕</button>
              </div>
            ))}
          </div>
          {rx.length < 30 && (
            <button type="button" onClick={() => setRx([...rx, { ...emptyRx }])} className="text-[13px] text-teal hover:text-teal-deep mt-3">
              + Add medicine
            </button>
          )}
        </section>

        <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
          <Field label="Advice for the patient (printed)">
            <textarea rows={3} value={text.advice} onChange={(e) => setText({ ...text, advice: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Follow-up on (optional)">
            <input type="date" value={followUp} min={fmt.todayYmd()} onChange={(e) => setFollowUp(e.target.value)} className={`${inputClass} max-w-[200px]`} />
            {followUp && (
              <button type="button" onClick={() => setBooking(true)} className="block text-[13px] text-teal hover:text-teal-deep mt-2">
                Book this follow-up appointment →
              </button>
            )}
          </Field>
        </section>

        {error && <ErrorNote>{error}</ErrorNote>}

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => save(false)} disabled={Boolean(saving)} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-60">
            {saving === "save" ? "Saving…" : "Save"}
          </button>
          <button onClick={() => save(true)} disabled={Boolean(saving)} className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft disabled:opacity-60">
            {saving === "complete" ? "Saving…" : "Save & complete visit"}
          </button>
          <button onClick={() => window.print()} className="text-sm font-medium text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">
            Print prescription
          </button>
          {savedAt && <span className="text-[12px] text-muted">Saved at {savedAt}. Print uses the saved version.</span>}
        </div>
      </div>

      {booking && (
        <BookingDialog
          initialPatient={patient._id}
          initialDoctor={doctor._id}
          initialDate={followUp}
          onClose={() => setBooking(false)}
          onDone={() => setBooking(false)}
        />
      )}

      {/* ---- Printable prescription (shown only when printing) ---- */}
      <div className="hidden print:block text-black p-8 text-[13px]">
        <div className="border-b-2 border-black pb-3 mb-4">
          <p className="text-2xl font-semibold">{clinic.name}</p>
          <p>{[clinic.address, clinic.phone, clinic.email].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex justify-between mb-4">
          <div>
            <p className="font-semibold">{patient.name}</p>
            <p>{[patient.gender && patient.gender !== "unspecified" ? patient.gender : null, patient.dob ? `${ageFromDob(patient.dob, fmt.todayYmd())} yrs` : null, patient.phone].filter(Boolean).join(" · ")}</p>
            {patient.allergies?.length > 0 && <p className="font-semibold">Allergies: {patient.allergies.join(", ")}</p>}
          </div>
          <div className="text-right">
            <p>{fmt.date(visit.visitDate)}</p>
            <p>{doctorLabel(doctor.name)}</p>
            {doctor.specialization && <p>{doctor.specialization}</p>}
          </div>
        </div>
        {text.diagnosis && <p className="mb-3"><strong>Diagnosis:</strong> {text.diagnosis}</p>}
        <p className="text-xl font-semibold mb-2">℞</p>
        <table className="w-full border-collapse mb-4">
          <thead>
            <tr className="border-b border-black text-left">
              <th className="py-1">Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th>
            </tr>
          </thead>
          <tbody>
            {filledRx.map((r, i) => (
              <tr key={i} className="border-b border-gray-300">
                <td className="py-1 font-medium">{r.drug}</td><td>{r.dose}</td><td>{r.frequency}</td><td>{r.duration}</td><td>{r.instructions}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {text.advice && <p className="mb-3 whitespace-pre-wrap"><strong>Advice:</strong> {text.advice}</p>}
        {followUp && <p className="mb-3"><strong>Follow-up:</strong> {fmt.date(`${followUp}T12:00:00Z`)}</p>}
        <div className="mt-16 text-right">
          <p className="border-t border-black inline-block pt-1 px-6">{doctorLabel(doctor.name)}</p>
        </div>
      </div>
    </>
  );
}

export default function VisitPage() {
  const { id } = useParams();
  const { user, ready, allowed } = useRequireRole("admin", "doctor");
  const fetcher = useCallback(() => api.getVisit(id), [id]);
  const { data, error, loading, reload } = useLoad(fetcher, ready && allowed);

  if (!ready || !user || !allowed) return null;

  return (
    <div>
      <div className="print:hidden">
        <PageHeader
          eyebrow="CONSULTATION"
          title="Visit record"
          description="Vitals, diagnosis, prescription and notes. Only admins and doctors can see this page."
        />
      </div>
      {loading && <Loading what="visit" className="px-4 md:px-10" />}
      {error && <ErrorNote className="mx-4 md:mx-10 my-6 md:my-8">{error}</ErrorNote>}
      {data && <VisitEditor key={data._id} visit={data} clinic={user.clinic} onSaved={reload} />}
    </div>
  );
}
