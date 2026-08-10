"use client";

import { useState } from "react";
import { useAuth } from "../lib/auth";

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(email, password);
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
          <h1 className="font-display text-[20px] text-ink mb-1">Staff sign in</h1>
          <p className="text-[13px] text-muted mb-6">Enter your clinic credentials to continue.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal transition-colors"
                placeholder="doctor@clinic.com"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-ink-soft mb-1.5">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal transition-colors"
                placeholder="••••••••"
              />
            </div>

            {error && (
              <p className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>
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

        <p className="text-center text-[12px] text-muted mt-5">
          No account yet? <a href="/register" className="text-teal underline">Create one</a>
        </p>
      </div>
    </div>
  );
}
