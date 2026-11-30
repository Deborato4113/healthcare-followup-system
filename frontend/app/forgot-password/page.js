"use client";

import { useState } from "react";
import Link from "next/link";
import AuthCard from "../components/AuthCard";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <AuthCard title="Check your email" footer={<Link href="/login" className="text-teal underline">Back to sign in</Link>}>
        <p className="text-sm text-ink-soft">
          If <span className="font-medium text-ink">{email.trim()}</span> has an account, we have sent it a link to choose a new password. The link works
          once, for one hour.
        </p>
        <p className="text-[13px] text-muted mt-4">Nothing arrived after a few minutes? Check the spam folder, or ask your clinic admin.</p>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Forgot your password?"
      intro="Enter the email you sign in with. We will send you a link to choose a new password."
      footer={<Link href="/login" className="text-teal underline">Back to sign in</Link>}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="doctor@clinic.com" />
        </Field>
        {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}
        <button type="submit" disabled={loading} className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60">
          {loading ? "Sending…" : "Send reset link"}
        </button>
      </form>
    </AuthCard>
  );
}
