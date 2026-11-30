"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import AuthCard from "../../components/AuthCard";
import Field, { inputClass } from "../../components/Field";
import { api } from "../../lib/api";

export default function ResetPasswordPage() {
  const { token } = useParams();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (password !== confirm) return setError("The two passwords are not the same.");
    setLoading(true);
    try {
      await api.resetPassword(String(token), password);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <AuthCard title="Password changed">
        <p className="text-sm text-ink-soft mb-6">Your new password is set, and every device that was signed in has been signed out.</p>
        <Link href="/login" className="block text-center w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep">
          Sign in
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Choose a new password"
      intro="At least 8 characters. A short sentence is easier to remember and harder to guess."
      footer={
        <>
          Link not working? <Link href="/forgot-password" className="text-teal underline">Ask for a new one</Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password">
          <input type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Type it again">
          <input type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
        </Field>
        {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}
        <button type="submit" disabled={loading} className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60">
          {loading ? "Saving…" : "Set new password"}
        </button>
      </form>
    </AuthCard>
  );
}
