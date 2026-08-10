"use client";

import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

const emptyForm = { name: "", email: "", password: "", specialization: "", role: "doctor" };

export default function DoctorsPage() {
  const { user, ready } = useAuth();
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (ready && user) load();
  }, [ready, user]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api.getDoctors();
      setDoctors(data);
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
      await api.createDoctor(form);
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
          Please <a href="/login" className="text-teal underline">sign in</a> to view doctors.
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="CLINIC STAFF"
        title="Doctors"
        description="Doctors and staff who can be assigned to appointments."
        action={
          <button
            onClick={() => setShowForm((v) => !v)}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
          >
            {showForm ? "Cancel" : "Add doctor"}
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
                placeholder="Dr. Jane Doe"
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
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Temporary password</label>
              <input
                required
                type="password"
                minLength={6}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
                placeholder="At least 6 characters"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Specialization</label>
              <input
                value={form.specialization}
                onChange={(e) => setForm({ ...form, specialization: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
                placeholder="General Physician"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Role</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-white"
              >
                <option value="doctor">Doctor</option>
                <option value="staff">Staff</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save doctor"}
              </button>
            </div>
          </form>
        )}

        {loading && <p className="text-sm text-muted">Loading doctors…</p>}

        {!loading && doctors.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No doctors yet</p>
            <p className="text-sm text-muted">Add a doctor so you can start booking appointments.</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {doctors.map((d) => (
            <div key={d._id} className="bg-card border border-line rounded-xl px-5 py-4">
              <p className="text-sm font-medium text-ink">{d.name}</p>
              <p className="text-[13px] text-muted">{d.specialization || "General"} · {d.role}</p>
              <p className="text-[12px] text-muted font-mono mt-1">{d.email}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
