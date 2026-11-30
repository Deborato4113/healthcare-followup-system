"use client";

import { useState } from "react";
import Modal from "./Modal";
import SlotPicker from "./SlotPicker";
import { api } from "../lib/api";
import { doctorLabel, useFormat } from "../lib/format";
import { ErrorNote } from "../components/State";

export default function RescheduleDialog({ appointment, onClose, onDone }) {
  const fmt = useFormat();
  const [date, setDate] = useState(() => fmt.parts(appointment.scheduledAt).ymd);
  const [slot, setSlot] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await api.rescheduleAppointment(appointment._id, slot);
      onDone();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Reschedule appointment" onClose={onClose}>
      <p className="text-sm text-ink mb-1">{appointment.patient?.name}</p>
      <p className="text-[13px] text-muted mb-4">
        {doctorLabel(appointment.doctor?.name)} · currently {fmt.dateTime(appointment.scheduledAt)}
      </p>

      <label className="block mb-4">
        <span className="block text-[12px] font-medium text-ink-soft mb-1.5">New date</span>
        <input
          type="date"
          min={fmt.todayYmd()}
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setSlot("");
          }}
          className="border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
        />
      </label>

      <SlotPicker doctorId={appointment.doctor?._id} date={date} value={slot} onChange={setSlot} />

      {error && <ErrorNote className="mt-4">{error}</ErrorNote>}

      <div className="flex justify-end gap-3 mt-6">
        <button onClick={onClose} className="text-sm text-ink-soft px-3 py-2">Cancel</button>
        <button
          onClick={confirm}
          disabled={!slot || saving}
          className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-50"
        >
          {saving ? "Moving…" : "Move appointment"}
        </button>
      </div>
      <p className="text-[12px] text-muted mt-3">The patient is notified of the new time automatically.</p>
    </Modal>
  );
}
