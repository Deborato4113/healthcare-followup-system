"use client";

import { Suspense, useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { ROLE_LABELS } from "../lib/permissions";
import { Loading } from "../components/State";

const btn = "bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors disabled:opacity-60";
const btnQuiet = "text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-paper disabled:opacity-60";

function Section({ title, intro, children }) {
  return (
    <section className="bg-card border border-line rounded-xl p-6">
      <h2 className="font-display text-[19px] text-ink mb-1">{title}</h2>
      {intro && <p className="text-[13px] text-muted mb-5 max-w-xl">{intro}</p>}
      {children}
    </section>
  );
}

const Alert = ({ tone = "error", children }) =>
  children ? (
    <p role={tone === "error" ? "alert" : "status"} className={`text-[13px] rounded-md px-3 py-2 ${tone === "error" ? "text-clay bg-clay-soft" : "text-teal-deep bg-sage-soft"}`}>
      {children}
    </p>
  ) : null;

// Shown once, right after the codes are made: they cannot be seen again
function RecoveryCodes({ codes, clinicName, onDone }) {
  const [copied, setCopied] = useState(false);
  const text = `Recovery codes for ${clinicName} (clinic dashboard)\nEach code works once. Keep them somewhere safe, away from your phone.\n\n${codes.join("\n")}\n`;

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="border border-amber/40 bg-amber-soft rounded-xl p-5">
      <p className="text-sm font-medium text-ink mb-1">Save your recovery codes now</p>
      <p className="text-[13px] text-ink-soft mb-4">
        If you lose your phone, each of these codes lets you sign in once. They will not be shown again.
      </p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[15px] text-ink mb-4" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnQuiet} onClick={download}>Download (.txt)</button>
        <button
          type="button"
          className={btnQuiet}
          onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {})}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className={btn} onClick={onDone}>I have saved them</button>
      </div>
    </div>
  );
}

function TwoFactor({ user, onChanged }) {
  const fmt = useFormat();
  const fetcher = useCallback(() => api.twoFactorStatus(), []);
  const { data: status, error: loadError, reload } = useLoad(fetcher, true);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState(null);
  const [mode, setMode] = useState(""); // "" | "disable" | "regenerate"
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const start = () => run(async () => setSetup(await api.setupTwoFactor()));
  const confirmSetup = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await api.enableTwoFactor(code.replace(/\s/g, ""));
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode("");
      reload();
      onChanged();
    });
  };
  const submitManage = (e) => {
    e.preventDefault();
    run(async () => {
      if (mode === "disable") {
        await api.disableTwoFactor(password, code.trim());
        onChanged();
      } else {
        const r = await api.newRecoveryCodes(password, code.trim());
        setCodes(r.recoveryCodes);
      }
      setMode("");
      setPassword("");
      setCode("");
      reload();
    });
  };

  if (codes) return <RecoveryCodes codes={codes} clinicName={user.clinic.name} onDone={() => setCodes(null)} />;
  if (loadError) return <Alert>{loadError}</Alert>;
  if (!status) return <Loading />;

  if (setup) {
    return (
      <div className="space-y-5">
        <ol className="text-sm text-ink-soft space-y-1 list-decimal pl-5">
          <li>Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy, 1Password…).</li>
          <li>In the app, add an account and scan this code.</li>
          <li>Type the 6-digit code the app shows.</li>
        </ol>
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}`}
            alt="QR code to scan with your authenticator app"
            width={184}
            height={184}
            className="border border-line rounded-lg bg-white qr-box p-2"
          />
          <div className="space-y-4 flex-1">
            <div>
              <p className="text-[12px] text-muted mb-1">Cannot scan? Type this key into the app instead:</p>
              <p className="font-mono text-[14px] text-ink break-all bg-paper border border-line rounded-md px-3 py-2 select-all">
                {setup.secret.match(/.{1,4}/g).join(" ")}
              </p>
            </div>
            <form onSubmit={confirmSetup} className="flex flex-wrap items-end gap-3">
              <Field label="Code from the app">
                <input
                  required
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]{6,7}"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={`${inputClass} font-mono tracking-widest w-36 text-center`}
                  placeholder="123456"
                />
              </Field>
              <button type="submit" disabled={busy} className={btn}>{busy ? "Checking…" : "Turn on"}</button>
              <button type="button" onClick={() => { setSetup(null); setCode(""); setError(""); }} className={btnQuiet}>Cancel</button>
            </form>
            <Alert>{error}</Alert>
          </div>
        </div>
      </div>
    );
  }

  if (!status.enabled) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-ink-soft">
          <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-line text-muted mr-2">OFF</span>
          Signing in needs only your password.
        </p>
        <button onClick={start} disabled={busy} className={btn}>{busy ? "Starting…" : "Set up two-step sign-in"}</button>
        <Alert>{error}</Alert>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">
        <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-teal text-white mr-2">ON</span>
        Since {fmt.date(status.enabledAt)}. {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? "" : "s"} left.
      </p>
      {status.recoveryCodesLeft <= 3 && (
        <Alert>You are running out of recovery codes. Make new ones so you are not locked out if you lose your phone.</Alert>
      )}
      {!mode && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setMode("regenerate")} className={btnQuiet}>Make new recovery codes</button>
          <button onClick={() => setMode("disable")} className="text-sm text-clay border border-clay/40 rounded-md px-4 py-2 hover:bg-clay-soft">Turn off</button>
        </div>
      )}
      {mode && (
        <form onSubmit={submitManage} className="space-y-3 max-w-md">
          <p className="text-[13px] text-ink-soft">
            {mode === "disable" ? "To turn it off, confirm with your password and a current code." : "Your old recovery codes will stop working. Confirm with your password and a current code."}
          </p>
          <Field label="Password">
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Code from the app (or a recovery code)">
            <input required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={`${inputClass} font-mono`} />
          </Field>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={mode === "disable" ? "bg-clay text-white text-sm font-medium rounded-md px-4 py-2 disabled:opacity-60" : btn}>
              {busy ? "Working…" : mode === "disable" ? "Turn off two-step sign-in" : "Make new codes"}
            </button>
            <button type="button" onClick={() => { setMode(""); setError(""); setPassword(""); setCode(""); }} className={btnQuiet}>Cancel</button>
          </div>
          <Alert>{error}</Alert>
        </form>
      )}
    </div>
  );
}

function ChangePassword({ user, setSession }) {
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setDone("");
    if (form.next !== form.confirm) return setError("The two new passwords are not the same.");
    setBusy(true);
    try {
      const r = await api.changePassword(form.current, form.next);
      // Other devices are signed out; keep this one signed in with the new token
      setSession({ ...user, token: r.token });
      setForm({ current: "", next: "", confirm: "" });
      setDone(r.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-3 gap-4 items-end">
      <Field label="Current password">
        <input type="password" required autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} className={inputClass} />
      </Field>
      <Field label="New password">
        <input type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} className={inputClass} />
      </Field>
      <Field label="New password again">
        <input type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} className={inputClass} />
      </Field>
      <div className="col-span-3 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={btn}>{busy ? "Saving…" : "Change password"}</button>
        <Alert>{error}</Alert>
        <Alert tone="ok">{done}</Alert>
      </div>
    </form>
  );
}

function AccountContent() {
  const { user, ready, setSession, refreshUser, logout } = useRequireAuth();
  const params = useSearchParams();
  const [error, setError] = useState("");

  if (!ready || !user) return null;

  async function signOutEverywhere() {
    if (!window.confirm("Sign out on every device, including this one?")) return;
    setError("");
    try {
      await api.signOutEverywhere();
      logout();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <PageHeader eyebrow="YOUR ACCOUNT" title="Account" description={`${user.name} · ${user.email} · ${ROLE_LABELS[user.role] || user.role}`} />
      <div className="px-10 py-8 space-y-6 max-w-4xl">
        {params.get("lowCodes") && (
          <Alert>You signed in with a recovery code and only a few are left. Make new ones below.</Alert>
        )}
        <Section
          title="Two-step sign-in"
          intro="After your password, also enter a code from an app on your phone. Someone who learns your password still cannot get in. Strongly recommended for admins."
        >
          <TwoFactor user={user} onChanged={() => refreshUser().catch(() => {})} />
        </Section>
        <Section title="Password" intro="Changing it signs you out on your other devices.">
          <ChangePassword user={user} setSession={setSession} />
        </Section>
        <Section title="Sessions" intro="Left yourself signed in on a shared or lost computer? End every session at once.">
          <button onClick={signOutEverywhere} className={btnQuiet}>Sign out everywhere</button>
          <div className="mt-3"><Alert>{error}</Alert></div>
        </Section>
      </div>
    </div>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={null}>
      <AccountContent />
    </Suspense>
  );
}
