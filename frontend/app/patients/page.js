"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";
import Pager from "../components/Pager";
import { Empty, ErrorNote, Loading } from "../components/State";
import { can } from "../lib/permissions";

const PAGE_SIZE = 24;

const emptyForm = {
  name: "",
  phone: "",
  email: "",
  notes: "",
  preferredChannel: "email",
  dob: "",
  gender: "unspecified",
  bloodGroup: "",
  allergies: "",
  currentMedications: "",
  language: "en",
  messagingOptOut: false,
};

const CHANNELS = [
  { value: "email", label: "Email" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "sms", label: "SMS" },
];
const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

const splitList = (text) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export default function PatientsPage() {
  const { user, ready } = useRequireAuth();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [actionError, setActionError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const fetcher = useCallback(() => api.getPatientsPage({ search: term, page, limit: PAGE_SIZE, sort: "name" }), [term, page]);
  const { data, error, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  function openNew() {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm((v) => !v);
  }

  function openEdit(p) {
    setEditingId(p._id);
    setForm({
      name: p.name,
      phone: p.phone,
      email: p.email,
      notes: p.notes || "",
      preferredChannel: p.preferredChannel || "email",
      dob: p.dob ? p.dob.slice(0, 10) : "",
      gender: p.gender || "unspecified",
      bloodGroup: p.bloodGroup || "",
      allergies: (p.allergies || []).join(", "),
      currentMedications: (p.currentMedications || []).join(", "),
      language: p.language || "en",
      messagingOptOut: Boolean(p.messagingOptOut),
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setForm(emptyForm);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setActionError("");
    try {
      const { messagingOptOut, ...rest } = form;
      const payload = {
        ...rest,
        ...(editingId ? { messagingOptOut } : {}),
        dob: form.dob || null,
        allergies: splitList(form.allergies),
        currentMedications: splitList(form.currentMedications),
      };
      if (editingId) await api.updatePatient(editingId, payload);
      else await api.createPatient(payload);
      closeForm();
      reload();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(p) {
    if (!window.confirm(`Delete ${p.name}? This cannot be undone.`)) return;
    setActionError("");
    try {
      await api.deletePatient(p._id);
      setPage(1);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  if (!ready || !user) return null;
  const patients = data?.items || [];
  const canWrite = can(user.role, "patients.write");

  async function exportPatients() {
    setExporting(true);
    setActionError("");
    try {
      await api.downloadExport("patients");
    } catch (err) {
      setActionError(err.message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="PATIENT RECORDS"
        title="Patients"
        description="Search existing patients, open a profile, or add a new record."
        action={
          <div className="flex flex-wrap gap-2">
            {can(user.role, "import.data") && (
              <Link href="/patients/import" className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">
                Import (CSV)
              </Link>
            )}
            {can(user.role, "export.data") && (
              <button onClick={exportPatients} disabled={exporting} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft disabled:opacity-60">
                {exporting ? "Preparing…" : "Export (CSV)"}
              </button>
            )}
            {canWrite && (
              <button
                onClick={() => (showForm ? closeForm() : openNew())}
                className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
              >
                {showForm ? "Cancel" : "Add patient"}
              </button>
            )}
          </div>
        }
      />

      <div className="px-4 md:px-10 py-6 md:py-8">
        <ErrorNote className="mb-4" onRetry={error ? reload : undefined}>{error || actionError}</ErrorNote>

        {showForm && canWrite && (
          <form onSubmit={handleSave} className="bg-card border border-line rounded-xl p-6 mb-6 grid grid-cols-2 gap-4">
            <p className="col-span-2 font-display text-[18px] text-ink">{editingId ? "Edit patient" : "New patient"}</p>
            <Field label="Full name">
              <input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Phone (with country code if different from the clinic's)">
              <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} placeholder={`${user.clinic.defaultCountryCode}XXXXXXXXXX`} />
            </Field>
            <Field label="Email">
              <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Send reminders via">
              <select value={form.preferredChannel} onChange={(e) => setForm({ ...form, preferredChannel: e.target.value })} className={inputClass}>
                {CHANNELS.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Date of birth (optional)">
              <input type="date" value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} className={inputClass} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Gender">
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className={inputClass}>
                  <option value="unspecified">Not specified</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>
              </Field>
              <Field label="Blood group">
                <select value={form.bloodGroup} onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })} className={inputClass}>
                  {BLOOD_GROUPS.map((g) => (
                    <option key={g} value={g}>{g || "Unknown"}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Allergies (comma separated)">
              <input value={form.allergies} onChange={(e) => setForm({ ...form, allergies: e.target.value })} className={inputClass} placeholder="Penicillin, peanuts" />
            </Field>
            <Field label="Current medications (comma separated)">
              <input value={form.currentMedications} onChange={(e) => setForm({ ...form, currentMedications: e.target.value })} className={inputClass} placeholder="Metformin 500mg" />
            </Field>
            <Field label="Message language">
              <select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className={inputClass}>
                <option value="en">English</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
            </Field>
            {editingId ? (
              <label className="flex items-center gap-2 text-sm text-ink-soft pt-6">
                <input type="checkbox" checked={form.messagingOptOut} onChange={(e) => setForm({ ...form, messagingOptOut: e.target.checked })} />
                Do not send this patient any messages (opted out)
              </label>
            ) : (
              <div />
            )}
            <Field label="Notes (optional)" className="col-span-2">
              <input maxLength={2000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
            </Field>
            <div className="col-span-2">
              <button type="submit" disabled={saving} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60">
                {saving ? "Saving…" : editingId ? "Save changes" : "Save patient"}
              </button>
            </div>
          </form>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setTerm(search.trim());
            setPage(1);
          }}
          className="flex gap-2 mb-6"
          role="search"
        >
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search patients"
            placeholder="Search by name, phone or email"
            className="flex-1 border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-card"
          />
          <button type="submit" className="text-sm font-medium text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">
            Search
          </button>
        </form>

        {loading && <Loading what="patients" />}

        {!loading && !error && patients.length === 0 && (
          <Empty
            title={term ? "No patients match" : "No patients yet"}
            action={
              term ? (
                <button
                  onClick={() => {
                    setSearch("");
                    setTerm("");
                    setPage(1);
                  }}
                  className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft"
                >
                  Clear search
                </button>
              ) : (
                canWrite && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <button onClick={openNew} className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">Add a patient</button>
                    {can(user.role, "import.data") && (
                      <Link href="/patients/import" className="text-sm font-medium text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-paper">Import from a CSV file</Link>
                    )}
                  </div>
                )
              )
            }
          >
            {term ? "Try a different name, phone number or email." : "Add your first patient, or bring them all in from a spreadsheet."}
          </Empty>
        )}

        <div className="grid grid-cols-2 gap-3">
          {patients.map((p) => (
            <div key={p._id} className="bg-card border border-line rounded-xl px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/patients/${p._id}`} className="text-sm font-medium text-ink hover:text-teal-deep">{p.name}</Link>
                  <p className="text-[13px] text-muted font-mono mt-0.5">{p.phone}</p>
                  <p className="text-[13px] text-muted truncate">{p.email}</p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-teal-deep bg-sage-soft rounded px-2 py-1">
                    {p.preferredChannel || "email"} · {p.language || "en"}
                  </span>
                  {p.messagingOptOut && (
                    <span className="font-mono text-[10px] uppercase tracking-wide text-clay bg-clay-soft rounded px-2 py-1">opted out</span>
                  )}
                </div>
              </div>
              {(p.allergies || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {p.allergies.map((a) => (
                    <span key={a} className="text-[11px] bg-clay-soft text-clay rounded px-1.5 py-0.5">{a}</span>
                  ))}
                </div>
              )}
              <div className="flex gap-3 mt-3 pt-2 border-t border-line">
                <Link href={`/patients/${p._id}`} className="text-[12px] font-medium text-teal hover:text-teal-deep">Profile</Link>
                {canWrite && (
                  <button onClick={() => openEdit(p)} className="text-[12px] font-medium text-teal hover:text-teal-deep">Edit</button>
                )}
                {user.role === "admin" && (
                  <button onClick={() => handleDelete(p)} className="text-[12px] font-medium text-clay hover:text-ink-soft">Delete</button>
                )}
              </div>
            </div>
          ))}
        </div>

        {data && <Pager page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} noun="patients" />}
      </div>
    </div>
  );
}
