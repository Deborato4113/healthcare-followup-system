"use client";

import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import StatusPill from "../components/StatusPill";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

const emptyForm = { patient: "", doctor: "", scheduledAt: "", reason: "" };

export default function AppointmentsPage() {
  const { user, ready } = useAuth();
  const [appointments, setAppointments] = useState([]);
  const [patients, setPatients] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");

  useEffect(() => {
    if (ready && user) {
      loadAppointments();
      api.getPatients().then(setPatients).catch(() => {});
      api.getDoctors().then(setDoctors).catch(() => {});
    }
  }, [ready, user]);

  async function loadAppointments(status = "") {
    setLoading(true);
    setError("");
    try {
      const data = await api.getAppointments(status ? { status } : {});
      setAppointments(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.createAppointment(form);
      setForm(emptyForm);
      setShowForm(false);
      await loadAppointments(statusFilter);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function handleFilterChange(status) {
    setStatusFilter(status);
    loadAppointments(status);
  }

  if (ready && !user) {
    return (
      <div className="p-10">
        <p className="text-sm text-ink-soft">
          Please <a href="/login" className="text-teal underline">sign in</a> to view appointments.
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="BOOKING"
        title="Appointments"
        description="Book a new visit and track status across the clinic."
        action={
          <button
            onClick={() => setShowForm((v) => !v)}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
          >
            {showForm ? "Cancel" : "Book appointment"}
          </button>
        }
      />

      <div className="px-10 py-8">
        {error && <p className="text-sm text-clay bg-clay-soft inline-block px-3 py-2 rounded-md mb-4">{error}</p>}

        {showForm && (
          <form onSubmit={handleCreate} className="bg-card border border-line rounded-xl p-6 mb-6 grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Patient</label>
              <select
                required
                value={form.patient}
                onChange={(e) => setForm({ ...form, patient: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-white"
              >
                <option value="">Select patient…</option>
                {patients.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} — {p.phone}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Doctor</label>
              {doctors.length === 0 ? (
                <p className="text-[13px] text-clay">
                  No doctors yet — <a href="/doctors" className="underline">add one first</a>.
                </p>
              ) : (
                <select
                  required
                  value={form.doctor}
                  onChange={(e) => setForm({ ...form, doctor: e.target.value })}
                  className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-white"
                >
                  <option value="">Select doctor…</option>
                  {doctors.map((d) => (
                    <option key={d._id} value={d._id}>Dr. {d.name} — {d.specialization || "General"}</option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Date & time</label>
              <input
                required
                type="datetime-local"
                value={form.scheduledAt}
                onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Reason (optional)</label>
              <input
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </div>
            <div className="col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60"
              >
                {saving ? "Booking…" : "Confirm booking"}
              </button>
            </div>
          </form>
        )}

        <div className="flex gap-2 mb-6">
          {["", "scheduled", "confirmed", "completed", "no-show", "cancelled"].map((s) => (
            <button
              key={s}
              onClick={() => handleFilterChange(s)}
              className={`text-[12px] font-medium rounded-full px-3 py-1.5 border transition-colors capitalize ${
                statusFilter === s ? "bg-ink text-white border-ink" : "text-ink-soft border-line hover:bg-card"
              }`}
            >
              {s || "All"}
            </button>
          ))}
        </div>

        {loading && <p className="text-sm text-muted">Loading appointments…</p>}

        {!loading && appointments.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No appointments here</p>
            <p className="text-sm text-muted">Book one above, or clear the filter.</p>
          </div>
        )}

        <div className="space-y-3">
          {appointments.map((appt) => (
            <div key={appt._id} className="bg-card border border-line rounded-xl px-6 py-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{appt.patient?.name}</p>
                <p className="text-[13px] text-muted">
                  {new Date(appt.scheduledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · Dr. {appt.doctor?.name}
                </p>
              </div>
              <StatusPill status={appt.status} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
