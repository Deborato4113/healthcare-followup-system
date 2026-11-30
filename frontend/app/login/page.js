"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Field, { inputClass } from "../components/Field";
import { AuthTopBar } from "../components/AuthCard";
import DemoRoles from "../components/DemoRoles";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

export default function LoginPage() {
  const router = useRouter();
  const { login, verifyTwoFactor, user, ready } = useAuth();
  // Set after a correct password when the account uses two-step sign-in
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [demo, setDemo] = useState(() => !/localhost|127\.0\.0\.1/.test(process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost"));

  // Already signed in? Go to the dashboard.
  useEffect(() => {
    if (ready && user) router.replace("/");
  }, [ready, user, router]);

  // Only offer clinic creation when the server allows it (first run, or the operator enabled sign-up)
  useEffect(() => {
    api
      .setupStatus()
      .then((r) => {
        setNeedsSetup(Boolean(r.needsSetup));
        setSignupOpen(Boolean(r.signupOpen));
        setDemo(Boolean(r.demo));
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = await login(email, password);
      if (result.challenge) setChallenge(result.challenge);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCode(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await verifyTwoFactor(challenge, code.trim());
    } catch (err) {
      setError(err.message);
      setCode("");
      // The 5-minute window ran out: start again from the password
      if (/expired/i.test(err.message)) setChallenge("");
    } finally {
      setLoading(false);
    }
  }

  if (challenge) {
    return (
      <div className="relative min-h-screen w-full flex items-center justify-center bg-paper px-6 py-16">
      <AuthTopBar />
        <div className="w-full max-w-sm">
          <Link href="/" className="block font-display text-[28px] text-ink text-center">PulseSync</Link>
          <div className="pulse-rule mx-auto mt-3 mb-8" />
          <div className="bg-card border border-line rounded-xl p-8">
            <h1 className="font-display text-[20px] text-ink mb-1">Two-step sign-in</h1>
            <p className="text-[13px] text-muted mb-6">
              {useRecovery
                ? "Enter one of the recovery codes you saved when you set this up. Each code works once."
                : "Open your authenticator app and enter the 6-digit code for this clinic."}
            </p>
            <form onSubmit={handleCode} className="space-y-4">
              <Field label={useRecovery ? "Recovery code" : "Code"}>
                <input
                  key={useRecovery ? "recovery" : "code"}
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  inputMode={useRecovery ? "text" : "numeric"}
                  pattern={useRecovery ? undefined : "[0-9 ]{6,7}"}
                  maxLength={useRecovery ? 20 : 7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={`${inputClass} font-mono tracking-widest text-center text-lg`}
                  placeholder={useRecovery ? "xxxx-xxxx-xxxx" : "123456"}
                />
              </Field>
              {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}
              <button type="submit" disabled={loading} className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60">
                {loading ? "Checking…" : "Continue"}
              </button>
            </form>
            <div className="flex justify-between mt-5 text-[12px]">
              <button type="button" onClick={() => { setUseRecovery(!useRecovery); setCode(""); setError(""); }} className="text-teal hover:text-teal-deep">
                {useRecovery ? "Use the app instead" : "Lost your phone? Use a recovery code"}
              </button>
              <button type="button" onClick={() => { setChallenge(""); setCode(""); setError(""); }} className="text-muted hover:text-ink-soft">
                Back
              </button>
            </div>
          </div>
          <p className="text-center text-[12px] text-muted mt-5">No phone and no recovery codes? Ask a clinic admin to reset your two-step sign-in.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-paper px-6 py-16">
      <AuthTopBar />
      <div className="w-full max-w-sm">
        <Link href="/" className="block font-display text-[28px] text-ink text-center">PulseSync</Link>
        <div className="pulse-rule mx-auto mt-3 mb-8" />

        <div className="bg-card border border-line rounded-xl p-8">
          <h1 className="font-display text-[20px] text-ink mb-1">Staff sign in</h1>
          <p className="text-[13px] text-muted mb-6">Enter your clinic credentials to continue.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <Field label="Email">
              <input
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
                placeholder="doctor@clinic.com"
              />
            </Field>
            <Field label="Password">
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </Field>

            <p className="text-right -mt-2">
              <Link href="/forgot-password" className="text-[12px] text-teal hover:text-teal-deep">Forgot password?</Link>
            </p>

            {error && (
              <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep transition-colors disabled:opacity-60"
            >
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        {demo && (
          <div className="mt-6 border border-line rounded-xl bg-card p-4">
            <p className="text-[13px] font-medium text-ink">Just looking around?</p>
            <p className="text-[12px] text-muted mt-0.5 mb-3">Try the demo clinic as one of these roles. No account needed.</p>
            <DemoRoles compact />
          </div>
        )}

        {needsSetup || signupOpen ? (
          <p className="text-center text-[12px] text-muted mt-5">
            {needsSetup ? "First time here? " : "New clinic? "}
            <Link href="/register" className="text-teal underline">Set up your clinic</Link>
          </p>
        ) : (
          <p className="text-center text-[12px] text-muted mt-5">
            Need an account? Ask your clinic admin to add you.
          </p>
        )}
      </div>
    </div>
  );
}
