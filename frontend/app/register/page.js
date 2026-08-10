"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../lib/api";

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", email: "", password: "", specialization: "", role: "admin" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await api.register(form);
      const { token, ...userData } = data;
      localStorage.setItem("clinic_token", token);
      localStorage.setItem("clinic_user", JSON.stringify(userData));
      router.push("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-paper px-6">
      <div className="w-full max-w-sm">
        <p className="font-display text-[28px] text-ink text-center">Follow-up</p>
        <div className="pulse-rule mx-auto mt-3 mb-8" />

        <div className="bg-card border border-line rounded-xl p-8">
          <h1 className="font-display text-[20px] text-ink mb-1">Create staff account</h1>
          <p className="text-[13px] text-muted mb-6">Set up the first account for your clinic.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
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
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
                placeholder="you@clinic.com"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal"
                placeholder="At least 6 characters"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Specialization (optional)</label>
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
                <option value="admin">Admin</option>
                <option value="doctor">Doctor</option>
                <option value="staff">Staff</option>
              </select>
            </div>

            {error && (
              <p className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60"
            >
              {loading ? "Creating account…" : "Create account"}
            </button>
          </form>
        </div>

        <p className="text-center text-[12px] text-muted mt-5">
          Already have an account? <a href="/login" className="text-teal underline">Sign in</a>
        </p>
      </div>
    </div>
  );
}
