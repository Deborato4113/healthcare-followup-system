"use client";

import { useCallback, useState } from "react";
import Modal from "./Modal";
import SlotPicker from "./SlotPicker";
import Field, { inputClass } from "./Field";
import { api } from "../lib/api";
import { doctorLabel, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { isBookable } from "../lib/permissions";
import { ErrorNote } from "../components/State";

// Books an appointment by choosing patient, doctor, day and a free slot.
// `initialDoctor` / `initialDate` pre-fill the form (the calendar uses them).
export default function BookingDialog({ initialDoctor = "", initialDate = "", initialPatient = "", onClose, onDone }) {
  const fmt = useFormat();
  const [patient, setPatient] = useState(initialPatient);
  const [doctor, setDoctor] = useState(initialDoctor);
  const [date, setDate] = useState(initialDate || fmt.todayYmd());
  const [slot, setSlot] = useState("");
  const [reason, setReason] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [everyDays, setEveryDays] = useState("30");
  const [times, setTimes] = useState("3");
  const [series, setSeries] = useState(null); // result of a repeating booking
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const patientsFetcher = useCallback(() => api.getPatients(), []);
  const doctorsFetcher = useCallback(() => api.getDoctors(), []);
  const patients = useLoad(patientsFetcher);
  const doctors = useLoad(doctorsFetcher);

  const bookable = (doctors.data || []).filter((d) => isBookable(d));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const created = await api.createAppointment({
        patient,
        doctor,
        scheduledAt: slot,
        reason,
        ...(repeat ? { repeat: { everyDays: Number(everyDays), times: Number(times) } } : {}),
      });
      // If some repeats could not be booked, show which ones before closing
      if (created.seriesResult?.skipped?.length) {
        setSeries(created.seriesResult);
        setSaving(false);
        return;
      }
      onDone();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Book appointment" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Patient">
            <select required value={patient} onChange={(e) => setPatient(e.target.value)} className={inputClass}>
              <option value="">Select patient…</option>
              {(patients.data || []).map((p) => (
                <option key={p._id} value={p._id}>{p.name} — {p.phone}</option>
              ))}
            </select>
          </Field>
          <Field label="Doctor">
            <select
              required
              value={doctor}
              onChange={(e) => {
                setDoctor(e.target.value);
                setSlot("");
              }}
              className={inputClass}
            >
              <option value="">Select doctor…</option>
              {bookable.map((d) => (
                <option key={d._id} value={d._id}>{doctorLabel(d.name)} — {d.specialization || "General"}</option>
              ))}
            </select>
          </Field>
          <Field label="Date">
            <input
              required
              type="date"
              min={fmt.todayYmd()}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setSlot("");
              }}
              className={inputClass}
            />
          </Field>
          <Field label="Reason (optional)">
            <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
          </Field>
        </div>

        <div>
          <p className="text-[12px] font-medium text-ink-soft mb-2">Time</p>
          <SlotPicker doctorId={doctor} date={date} value={slot} onChange={setSlot} />
        </div>

        <div className="border-t border-line pt-4">
          <label className="flex items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
            Repeat this appointment
          </label>
          {repeat && (
            <div className="flex flex-wrap items-center gap-2 mt-3 text-sm text-ink-soft">
              every
              <input type="number" min={1} max={365} value={everyDays} onChange={(e) => setEveryDays(e.target.value)} className="w-20 border border-line rounded-md px-2 py-1" aria-label="Days between visits" />
              days, for
              <input type="number" min={1} max={12} value={times} onChange={(e) => setTimes(e.target.value)} className="w-16 border border-line rounded-md px-2 py-1" aria-label="Number of repeats" />
              more visits at the same time. Dates that are not free are skipped and listed afterwards.
            </div>
          )}
        </div>

        {series && (
          <div className="text-[13px] bg-clay-soft rounded-md px-3 py-2">
            <p className="font-medium text-ink mb-1">{series.created} booked, {series.skipped.length} skipped:</p>
            <ul className="list-disc pl-5 text-ink-soft">
              {series.skipped.map((x, i) => <li key={i}>{x.date}: {x.reason}</li>)}
            </ul>
            <button type="button" onClick={onDone} className="mt-2 text-teal-deep underline">Done</button>
          </div>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
        {doctors.error && <p role="alert" className="text-[13px] text-clay">{doctors.error}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="text-sm text-ink-soft px-3 py-2">Cancel</button>
          <button
            type="submit"
            disabled={!slot || !patient || saving || Boolean(series)}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-50"
          >
            {saving ? "Booking…" : "Confirm booking"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
