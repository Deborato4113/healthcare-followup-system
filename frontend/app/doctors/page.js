"use client";

import { useCallback, useState } from "react";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import Modal from "../components/Modal";
import HoursEditor from "../components/HoursEditor";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { isBookable, ROLE_LABELS } from "../lib/permissions";
import { ErrorNote, Loading } from "../components/State";

const emptyForm = { name: "", email: "", password: "", specialization: "", role: "doctor" };

// Edits one doctor's working hours, slot length and time off.
function ScheduleDialog({ doctor, clinic, onClose, onSaved }) {
  const fmt = useFormat();
  const [useClinicHours, setUseClinicHours] = useState(!doctor.weeklyHours?.length);
  const [hours, setHours] = useState(
    doctor.weeklyHours?.length
      ? doctor.weeklyHours.map((h) => ({ day: h.day, start: h.start, end: h.end }))
      : clinic.settings.workingHours.map((h) => ({ ...h }))
  );
  const [slotMinutes, setSlotMinutes] = useState(doctor.slotMinutes ? String(doctor.slotMinutes) : "");
  const [timeOff, setTimeOff] = useState(doctor.timeOff || []);
  const [off, setOff] = useState({ from: "", to: "", reason: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api.updateSchedule(doctor._id, {
        weeklyHours: useClinicHours ? [] : hours,
        slotMinutes: slotMinutes === "" ? null : Number(slotMinutes),
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  async function addOff(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      const res = await api.addTimeOff(doctor._id, off);
      setTimeOff(res.timeOff);
      setOff({ from: "", to: "", reason: "" });
      if (res.conflictingAppointments > 0) {
        setNotice(
          `${res.conflictingAppointments} existing appointment(s) fall in this period. Reschedule them from the Calendar or Appointments page.`
        );
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeOff(id) {
    setError("");
    try {
      const res = await api.removeTimeOff(doctor._id, id);
      setTimeOff(res.timeOff);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal title={`Schedule — ${doctor.name}`} onClose={onClose} wide>
      <div className="space-y-6">
        <section>
          <label className="flex items-center gap-2 text-sm text-ink-soft mb-3">
            <input type="checkbox" checked={useClinicHours} onChange={(e) => setUseClinicHours(e.target.checked)} />
            Follow the clinic&apos;s working hours
          </label>
          {!useClinicHours && <HoursEditor value={hours} onChange={setHours} />}
        </section>

        <Field label={`Appointment length in minutes (blank = clinic default of ${clinic.settings.slotMinutes})`}>
          <input
            type="number"
            min={5}
            max={120}
            value={slotMinutes}
            onChange={(e) => setSlotMinutes(e.target.value)}
            className={`${inputClass} max-w-[140px]`}
          />
        </Field>

        <section className="border-t border-line pt-5">
          <p className="font-medium text-sm text-ink mb-3">Time off</p>
          {timeOff.length === 0 && <p className="text-[13px] text-muted mb-3">No time off scheduled.</p>}
          <ul className="space-y-2 mb-4">
            {timeOff.map((t) => (
              <li key={t._id} className="flex items-center justify-between text-[13px] bg-paper rounded-md px-3 py-2">
                <span className="text-ink-soft">
                  {fmt.date(t.from)} – {fmt.date(new Date(new Date(t.to).getTime() - 1))}
                  {t.reason ? ` · ${t.reason}` : ""}
                </span>
                <button onClick={() => removeOff(t._id)} className="text-clay hover:text-ink-soft text-[12px]">Remove</button>
              </li>
            ))}
          </ul>
          <form onSubmit={addOff} className="grid grid-cols-3 gap-3 items-end">
            <Field label="From">
              <input required type="date" value={off.from} onChange={(e) => setOff({ ...off, from: e.target.value })} className={inputClass} />
            </Field>
            <Field label="To (inclusive)">
              <input required type="date" min={off.from || undefined} value={off.to} onChange={(e) => setOff({ ...off, to: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Reason">
              <input maxLength={200} value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} className={inputClass} placeholder="Leave, conference…" />
            </Field>
            <div className="col-span-3">
              <button type="submit" className="text-sm font-medium text-teal border border-teal rounded-md px-3 py-1.5 hover:bg-sage-soft">
                Add time off
              </button>
            </div>
          </form>
          {notice && <p className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2 mt-3">{notice}</p>}
        </section>

        {error && <ErrorNote>{error}</ErrorNote>}

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="text-sm text-ink-soft px-3 py-2">Close</button>
          <button onClick={save} disabled={saving} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-60">
            {saving ? "Saving…" : "Save hours"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function DoctorsPage() {
  const { user, ready, refreshUser } = useRequireAuth();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [editing, setEditing] = useState(null);

  const isAdmin = user?.role === "admin";
  const fetcher = useCallback(() => api.getDoctors(), []);
  const { data, error, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    setActionError("");
    try {
      await api.createDoctor(form);
      setForm(emptyForm);
      setShowForm(false);
      reload();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // Admin help for a colleague: lost phone (turn off their two-step sign-in) or lost laptop (end their sessions)
  async function accountAction(d, kind) {
    const question =
      kind === "reset2fa"
        ? `Turn off two-step sign-in for ${d.name}? Only do this after checking it is really them asking (for example, in person). They will be signed out and can set it up again.`
        : `Sign ${d.name} out on every device?`;
    if (!window.confirm(question)) return;
    setActionError("");
    try {
      if (kind === "reset2fa") await api.resetUserTwoFactor(d._id);
      else await api.signOutUser(d._id);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  async function handleDeactivate(d) {
    if (!window.confirm(`Deactivate ${d.name}? They will no longer be able to sign in or be booked.`)) return;
    setActionError("");
    try {
      await api.deactivateDoctor(d._id);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  if (!ready || !user) return null;
  const doctors = data || [];

  return (
    <div>
      <PageHeader
        eyebrow="CLINIC STAFF"
        title="Doctors"
        description="Doctors and staff, their working hours and time off."
        action={
          isAdmin && (
            <button
              onClick={() => setShowForm((v) => !v)}
              className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
            >
              {showForm ? "Cancel" : "Add doctor"}
            </button>
          )
        }
      />

      <div className="px-10 py-8">
        {(error || actionError) && (
          <ErrorNote className="mb-4">{error || actionError}</ErrorNote>
        )}

        {isAdmin && showForm && (
          <form onSubmit={handleCreate} className="bg-card border border-line rounded-xl p-6 mb-6 grid grid-cols-2 gap-4">
            <Field label="Full name">
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} placeholder="Dr. Jane Doe" />
            </Field>
            <Field label="Email">
              <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Temporary password">
              <input required type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} placeholder="At least 8 characters" />
            </Field>
            <Field label="Specialization">
              <input value={form.specialization} onChange={(e) => setForm({ ...form, specialization: e.target.value })} className={inputClass} placeholder="General Physician" />
            </Field>
            <Field label="Role">
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={inputClass}>
                <option value="doctor">Doctor</option>
                <option value="receptionist">Receptionist (front desk and message log; no visit notes)</option>
                <option value="accountant">Accountant (billing, payments and revenue reports only)</option>
                <option value="staff">Staff (original front-desk role; no visit notes)</option>
                <option value="admin">Admin</option>
              </select>
            </Field>
            <div className="col-span-2">
              <button type="submit" disabled={saving} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60">
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}

        {loading && <Loading what="doctors" />}

        {!loading && doctors.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No doctors yet</p>
            <p className="text-sm text-muted">
              {isAdmin ? "Add a doctor so you can start booking appointments." : "Ask a clinic admin to add doctors."}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {doctors.map((d) => {
            const canEdit = isBookable(d) && (isAdmin || d._id === user._id);
            return (
              <div key={d._id} className="bg-card border border-line rounded-xl px-5 py-4">
                <p className="text-sm font-medium text-ink">{d.name}</p>
                <p className="text-[13px] text-muted">{isBookable(d) ? `${d.specialization || "General"} · ` : ""}{ROLE_LABELS[d.role] || d.role}</p>
                <p className="text-[12px] text-muted font-mono mt-1">{d.email}</p>
                {isAdmin && (
                  <p className="text-[12px] mt-1">
                    {d.twoFactor?.enabled ? (
                      <span className="text-teal-deep">Two-step sign-in on</span>
                    ) : (
                      <span className="text-muted">Two-step sign-in off</span>
                    )}
                  </p>
                )}
                {isBookable(d) && (
                  <p className="text-[12px] text-ink-soft mt-2">
                    {d.weeklyHours?.length ? "Custom working hours" : "Clinic working hours"}
                    {d.timeOff?.length ? ` · ${d.timeOff.length} time-off block${d.timeOff.length > 1 ? "s" : ""}` : ""}
                  </p>
                )}
                <div className="flex gap-4 mt-3 pt-2 border-t border-line">
                  {canEdit && (
                    <button onClick={() => setEditing(d)} className="text-[12px] font-medium text-teal hover:text-teal-deep">
                      Schedule &amp; time off
                    </button>
                  )}
                  {isAdmin && d._id !== user._id && d.twoFactor?.enabled && (
                    <button onClick={() => accountAction(d, "reset2fa")} className="text-[12px] font-medium text-ink-soft hover:text-ink">
                      Reset two-step
                    </button>
                  )}
                  {isAdmin && d._id !== user._id && (
                    <button onClick={() => accountAction(d, "signout")} className="text-[12px] font-medium text-ink-soft hover:text-ink">
                      Sign out everywhere
                    </button>
                  )}
                  {isAdmin && d._id !== user._id && (
                    <button onClick={() => handleDeactivate(d)} className="text-[12px] font-medium text-clay hover:text-ink-soft">
                      Deactivate
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {editing && (
        <ScheduleDialog
          doctor={editing}
          clinic={user.clinic}
          onClose={() => {
            setEditing(null);
            reload();
          }}
          onSaved={async () => {
            setEditing(null);
            reload();
            try {
              await refreshUser();
            } catch {
              /* the next page load refreshes it */
            }
          }}
        />
      )}
    </div>
  );
}
