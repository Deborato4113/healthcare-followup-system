"use client";

import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

const emptyForm = { name: "", phone: "", email: "", notes: "" };

export default function PatientsPage() {
  const { user, ready } = useAuth();
  const [patients, setPatients] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (ready && user) load();
  }, [ready, user]);

  async function load(searchTerm = "") {
    setLoading(true);
    setError("");
    try {
      const data = await api.getPatients(searchTerm);
      setPatients(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    load(search);
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.createPatient(form);
      setForm(emptyForm);
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (ready && !user) {
    return (
      <div className="p-10">
        <p className="text-sm text-ink-soft">
          Please <a href="/login" className="text-teal underline">sign in</a> to view patients.
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="PATIENT RECORDS"
        title="Patients"
        description="Search existing patients or add a new record."
        action={
          <button
            onClick={() => setShowForm((v) => !v)}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
          >
            {showForm ? "Cancel" : "Add patient"}
          </button>
        }
      />

      <div className="px-10 py-8">
        {error && <p className="text-sm text-clay bg-clay-soft inline-block px-3 py-2 rounded-md mb-4">{error}</p>}

        {showForm && (
          <form onSubmit={handleCreate} className="bg-card border border-line rounded-xl p-6 mb-6 grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Full name</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Phone (E.164, e.g. +91...)</label>
              <input
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
                placeholder="+91XXXXXXXXXX"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Email</label>
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Notes (optional)</label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </div>
            <div className="col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save patient"}
              </button>
            </div>
          </form>
        )}

        <form onSubmit={handleSearchSubmit} className="flex gap-2 mb-6">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone or email"
            className="flex-1 border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-card"
          />
          <button type="submit" className="text-sm font-medium text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">
            Search
          </button>
        </form>

        {loading && <p className="text-sm text-muted">Loading patients…</p>}

        {!loading && patients.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No patients found</p>
            <p className="text-sm text-muted">Add a patient to get started.</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {patients.map((p) => (
            <div key={p._id} className="bg-card border border-line rounded-xl px-5 py-4">
              <p className="text-sm font-medium text-ink">{p.name}</p>
              <p className="text-[13px] text-muted font-mono mt-0.5">{p.phone}</p>
              <p className="text-[13px] text-muted">{p.email}</p>
              {p.notes && <p className="text-[12px] text-ink-soft mt-2 border-t border-line pt-2">{p.notes}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
