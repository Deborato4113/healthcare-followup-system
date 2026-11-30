"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Field, { inputClass } from "../components/Field";
import { AuthTopBar } from "../components/AuthCard";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

// Creates a new clinic together with its first (admin) account. The server only allows this on first
// run, or when the operator has set ALLOW_CLINIC_SIGNUP=true. More staff are added from the Doctors page.
export default function RegisterPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [form, setForm] = useState({ clinicName: "", country: "IN", name: "", email: "", password: "", specialization: "" });
  const [regions, setRegions] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null); // null = still checking

  useEffect(() => {
    api.setupStatus().then((r) => setOpen(Boolean(r.signupOpen))).catch(() => setOpen(false));
    api.regions().then(setRegions).catch(() => {});
  }, []);

  const region = regions.find((r) => r.code === form.country);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      setSession(await api.register(form));
      router.push("/settings");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-paper px-6 py-16">
      <AuthTopBar />
      <div className="w-full max-w-md">
        <Link href="/" className="block font-display text-[28px] text-ink text-center">Follow-up</Link>
        <div className="pulse-rule mx-auto mt-3 mb-8" />

        <div className="bg-card border border-line rounded-xl p-8">
          {open === null && <p className="text-sm text-muted">Checking setup…</p>}

          {open === false && (
            <>
              <h1 className="font-display text-[20px] text-ink mb-1">Sign-up is closed</h1>
              <p className="text-[13px] text-muted mb-4">
                Ask your clinic admin to add you from the Doctors page, or ask the platform operator to create your clinic.
              </p>
              <Link href="/login" className="text-[13px] text-teal underline">Go to sign in</Link>
            </>
          )}

          {open && (
            <>
              <h1 className="font-display text-[20px] text-ink mb-1">Set up your clinic</h1>
              <p className="text-[13px] text-muted mb-6">Create the clinic and its admin account. You can change everything later in Settings.</p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <Field label="Clinic name">
                  <input required maxLength={120} value={form.clinicName} onChange={set("clinicName")} className={inputClass} placeholder="Sunrise Family Clinic" />
                </Field>
                <Field label="Country">
                  <select value={form.country} onChange={set("country")} className={inputClass}>
                    {regions.length === 0 && <option value="IN">India</option>}
                    {regions.map((r) => (
                      <option key={r.code} value={r.code}>{r.name}</option>
                    ))}
                  </select>
                  {region && (
                    <span className="block text-[12px] text-muted mt-1">
                      Timezone {region.timezone} · currency {region.currency} · phone {region.callingCode}
                    </span>
                  )}
                </Field>
                <Field label="Your full name">
                  <input required value={form.name} onChange={set("name")} className={inputClass} placeholder="Dr. Jane Doe" />
                </Field>
                <Field label="Email">
                  <input type="email" required autoComplete="username" value={form.email} onChange={set("email")} className={inputClass} placeholder="you@clinic.com" />
                </Field>
                <Field label="Password">
                  <input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set("password")} className={inputClass} placeholder="At least 8 characters" />
                </Field>
                <Field label="Specialization (optional)">
                  <input value={form.specialization} onChange={set("specialization")} className={inputClass} placeholder="General Physician" />
                </Field>

                {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}

                <button type="submit" disabled={loading} className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60">
                  {loading ? "Creating…" : "Create clinic"}
                </button>
              </form>
            </>
          )}
        </div>

        {open && (
          <p className="text-center text-[12px] text-muted mt-5">
            Already have an account? <Link href="/login" className="text-teal underline">Sign in</Link>
          </p>
        )}
      </div>
    </div>
  );
}
