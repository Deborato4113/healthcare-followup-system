"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ThemeButton from "./ThemeButton";
import DemoRoles from "./DemoRoles";
import { api } from "../lib/api";

// The front page, shown at "/" to anyone who is not signed in. Signed-in staff see the Today screen there instead.
// Everything on it describes what the software does; the preview uses made-up example patients.

const FEATURES = [
  {
    mark: "01",
    title: "Reminders that send themselves",
    text: "Every appointment gets a reminder by WhatsApp, SMS or email before it starts, in English or Hindi. On WhatsApp and SMS, patients can reply to confirm or cancel.",
  },
  {
    mark: "02",
    title: "Follow-ups nobody forgets",
    text: "When a doctor asks a patient to come back, the date is tracked. Overdue patients appear on the front desk's screen until they book.",
  },
  {
    mark: "03",
    title: "The whole day on one screen",
    text: "Who is booked, who has arrived, who has been seen. Arrived, Done, No-show and Remind are one tap each, with undo for slips.",
  },
  {
    mark: "04",
    title: "Online booking",
    text: "Your own booking page shows only free slots. When someone cancels, the waiting list is offered the slot automatically.",
  },
  {
    mark: "05",
    title: "Bills and payments",
    text: "Invoices fill in from your price list, with tax. Send a payment link, record cash or UPI, and see what is still owed.",
  },
  {
    mark: "06",
    title: "Records and prescriptions",
    text: "Visit notes, vitals, allergies and printable prescriptions, kept with the patient. Feedback is asked for after each visit.",
  },
];

const STEPS = [
  { title: "Set up your clinic", text: "Name, hours, doctors and prices. Takes a few minutes; a checklist shows what is left." },
  { title: "Bring in your patients", text: "Add them one by one or import a spreadsheet. Existing numbers are never duplicated." },
  { title: "Let it run", text: "Reminders, follow-ups and feedback go out on schedule. Your team just works the day." },
];

const SAFEGUARDS = [
  ["Separate roles", "Admin, doctor, reception and accounts each see only what their job needs."],
  ["Two-step sign-in", "Codes from an authenticator app, with recovery codes."],
  ["Encrypted backups", "The whole database, every night, locked with your own passphrase."],
  ["Audit log", "Who changed what, and when."],
];

// An illustration of the Today screen. Static HTML, so it stays sharp and follows the light/dark theme.
function Preview() {
  const rows = [
    { time: "09:30", name: "Meera S.", detail: "Check-up", state: "done" },
    { time: "10:00", name: "Rahul K.", detail: "Dressing", state: "arrived" },
    { time: "10:30", name: "Fatima B.", detail: "Follow-up", state: "next" },
  ];
  return (
    <div className="relative pb-32" aria-hidden="true">
      <div className="landing-glow" />
      <div className="relative bg-card border border-line rounded-2xl shadow-xl p-4 sm:p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="font-mono text-[10px] text-teal tracking-wide">TUESDAY, 9 DECEMBER</p>
            <p className="font-display text-[22px] text-ink leading-tight">Today</p>
          </div>
          <span className="text-[11px] font-medium bg-teal text-white rounded-md px-2.5 py-1">Book</span>
        </div>
        <div className="keep-cols grid grid-cols-3 gap-2 mb-4">
          {[
            ["TO ARRIVE", "7", "text-ink"],
            ["WAITING", "2", "text-teal-deep"],
            ["SEEN", "11", "text-ink"],
          ].map(([label, value, tone]) => (
            <div key={label} className="border border-line rounded-lg px-3 py-2">
              <p className="font-mono text-[9px] text-muted">{label}</p>
              <p className={`font-display text-[22px] leading-none mt-1 ${tone}`}>{value}</p>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.time} className={`flex items-center gap-3 border rounded-lg px-3 py-2.5 ${r.state === "next" ? "border-teal" : "border-line"}`}>
              <span className="font-mono text-[12px] text-teal-deep w-11 shrink-0">{r.time}</span>
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-ink truncate">
                  {r.name}
                  {r.state === "next" && <span className="ml-2 font-mono text-[9px] uppercase text-teal-deep">next</span>}
                </p>
                <p className="text-[11px] text-muted">{r.detail}</p>
              </div>
              {r.state === "done" && <span className="text-[10px] font-medium bg-sage-soft text-teal-deep rounded-full px-2 py-0.5">Completed</span>}
              {r.state === "arrived" && <span className="text-[10px] font-medium bg-teal text-white rounded-md px-2 py-0.5">✓ Arrived</span>}
              {r.state === "next" && <span className="text-[10px] font-medium border border-line text-ink-soft rounded-md px-2 py-0.5">Remind</span>}
            </div>
          ))}
        </div>
      </div>

      {/* A reminder as the patient receives it */}
      <div className="landing-float absolute bottom-0 -left-2 sm:-left-10 w-[250px] bg-card border border-line rounded-2xl rounded-bl-sm shadow-lg p-3.5">
        <p className="font-mono text-[9px] text-muted mb-1">REMINDER · WHATSAPP</p>
        <p className="text-[12px] text-ink leading-snug">Hi Fatima, this is a reminder of your appointment tomorrow at 10:30 am with Dr. Rao.</p>
        <p className="text-[12px] text-ink-soft mt-1.5">Reply CONFIRM or CANCEL.</p>
        <p className="font-mono text-[9px] text-teal-deep mt-2 text-right">✓✓ confirmed</p>
      </div>
    </div>
  );
}

// The heartbeat line under the headline: drawn once on load
function Heartbeat() {
  return (
    <svg className="landing-beat w-full max-w-[420px] h-10 text-teal" viewBox="0 0 420 40" fill="none" aria-hidden="true">
      <path
        d="M0 20 H150 L162 20 L170 6 L180 34 L190 12 L198 20 H420"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength="1"
      />
    </svg>
  );
}

export default function Landing() {
  // "Set up your clinic" is only offered when the server allows new clinics (first run, or sign-up opened)
  const [canSetUp, setCanSetUp] = useState(false);
  // A demo site also offers "Try the live demo": one click into a clinic full of sample data
  // Shown straight away on a hosted site (the server may be asleep and slow to answer); hidden if the server says demo is off
  const [demo, setDemo] = useState(() => !/localhost|127\.0\.0\.1/.test(process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost"));
  useEffect(() => {
    let live = true;
    api
      .setupStatus()
      .then((r) => {
        if (!live) return;
        setCanSetUp(Boolean(r.needsSetup || r.signupOpen));
        setDemo(Boolean(r.demo));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="landing bg-paper text-ink min-h-screen overflow-x-hidden">
      {/* ---- Top bar */}
      <header className="max-w-6xl mx-auto px-5 md:px-8 py-5 flex items-center justify-between gap-4">
        <Link href="/" className="flex flex-col">
          <span className="font-display text-[24px] leading-none text-ink">PulseSync</span>
          <span className="pulse-rule mt-2" />
        </Link>
        <nav aria-label="Front page" className="hidden md:flex items-center gap-7 text-[14px] text-ink-soft">
          {demo && <a href="#demo" className="hover:text-ink">Live demo</a>}
          <a href="#features" className="hover:text-ink">What it does</a>
          <a href="#how" className="hover:text-ink">How it works</a>
          <a href="#safety" className="hover:text-ink">Security</a>
        </nav>
        <div className="flex items-center gap-2">
          <ThemeButton />
          <Link href="/login" className="text-[14px] font-medium text-white bg-teal hover:bg-teal-deep rounded-md px-4 py-2 transition-colors">
            Sign in
          </Link>
        </div>
      </header>

      <main>
        {/* ---- Hero */}
        <section className="max-w-6xl mx-auto px-5 md:px-8 pt-10 md:pt-16 pb-24 md:pb-28 grid md:grid-cols-[1.05fr_0.95fr] gap-14 md:gap-12 items-center">
          <div className="landing-rise">
            <p className="font-mono text-[11px] text-teal tracking-[0.14em] mb-5">APPOINTMENTS · REMINDERS · FOLLOW-UPS</p>
            <h1 className="font-display text-[36px] sm:text-[46px] md:text-[54px] leading-[1.06] tracking-[-0.01em] text-ink">
              Behind Every Patient, a Promise.
              <br />
              <span className="italic text-teal-deep">Through Every Journey, a Commitment to Care.</span>
            </h1>
            <Heartbeat />
            <p className="text-[16px] md:text-[17px] leading-relaxed text-ink-soft max-w-xl mt-2">
              PulseSync reminds patients before every visit, tracks the check-ups their doctor asked for, and gives your front desk the whole day
              on one screen, so less slips through.
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-8">
              {demo ? (
                <>
                  <a href="#demo" className="text-[15px] font-medium text-white bg-teal hover:bg-teal-deep rounded-md px-6 py-3 transition-colors">
                    Try the live demo
                  </a>
                  <Link href="/login" className="text-[15px] font-medium text-teal-deep border border-teal hover:bg-sage-soft rounded-md px-6 py-3 transition-colors">
                    Staff sign in
                  </Link>
                </>
              ) : (
                <Link href="/login" className="text-[15px] font-medium text-white bg-teal hover:bg-teal-deep rounded-md px-6 py-3 transition-colors">
                  Sign in to your clinic
                </Link>
              )}
              {demo ? null : canSetUp ? (
                <Link href="/register" className="text-[15px] font-medium text-teal-deep border border-teal hover:bg-sage-soft rounded-md px-6 py-3 transition-colors">
                  Set up a new clinic
                </Link>
              ) : (
                <a href="#features" className="text-[15px] font-medium text-ink-soft hover:text-ink px-2 py-3">
                  See what it does ↓
                </a>
              )}
            </div>
            <p className="text-[13px] text-muted mt-5">
              {demo ? "No sign-up needed: pick a role and look around a clinic full of sample data." : "Works on a phone at the front desk and on any computer. Install it like an app."}
            </p>
          </div>
          <div className="landing-rise landing-rise-2 md:pl-6">
            <Preview />
          </div>
        </section>

        {/* ---- Live demo (demo sites only) */}
        {demo && (
          <section id="demo" className="border-t border-line bg-card scroll-mt-4">
            <div className="max-w-6xl mx-auto px-5 md:px-8 py-16 md:py-20">
              <div className="max-w-2xl mb-8">
                <p className="font-mono text-[11px] text-teal tracking-[0.14em] mb-3">LIVE DEMO</p>
                <h2 className="font-display text-[32px] md:text-[40px] leading-tight text-ink">Look around, no account needed.</h2>
                <p className="text-[15px] text-ink-soft mt-3">
                  Choose who you want to be. You get a working clinic with patients, appointments and bills. Click anything: nothing you do affects a real clinic, and no real message is ever sent.
                </p>
              </div>
              <DemoRoles />
            </div>
          </section>
        )}

        {/* ---- Features */}
        <section id="features" className="border-t border-line bg-card scroll-mt-4">
          <div className="max-w-6xl mx-auto px-5 md:px-8 py-20 md:py-24">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-[11px] text-teal tracking-[0.14em] mb-3">WHAT IT DOES</p>
              <h2 className="font-display text-[32px] md:text-[40px] leading-tight text-ink">The busywork of a clinic, handled.</h2>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-line border border-line rounded-2xl overflow-hidden">
              {FEATURES.map((f) => (
                <div key={f.title} className="bg-card p-6 md:p-7 group">
                  <p className="font-mono text-[11px] text-muted mb-5">{f.mark}</p>
                  <h3 className="font-display text-[21px] leading-snug text-ink mb-2 group-hover:text-teal-deep transition-colors">{f.title}</h3>
                  <p className="text-[14px] leading-relaxed text-ink-soft">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---- How it works */}
        <section id="how" className="border-t border-line scroll-mt-4">
          <div className="max-w-6xl mx-auto px-5 md:px-8 py-20 md:py-24 grid md:grid-cols-[0.8fr_1.2fr] gap-10 md:gap-16">
            <div>
              <p className="font-mono text-[11px] text-teal tracking-[0.14em] mb-3">HOW IT WORKS</p>
              <h2 className="font-display text-[32px] md:text-[40px] leading-tight text-ink">Up and running in an afternoon.</h2>
            </div>
            <ol className="space-y-0">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-5 md:gap-7 py-6 border-b border-line last:border-b-0 first:pt-0">
                  <span className="font-display italic text-[40px] leading-none text-teal w-8 shrink-0">{i + 1}</span>
                  <div>
                    <h3 className="text-[17px] font-semibold text-ink mb-1">{s.title}</h3>
                    <p className="text-[14px] leading-relaxed text-ink-soft">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---- Security */}
        <section id="safety" className="border-t border-line bg-card scroll-mt-4">
          <div className="max-w-6xl mx-auto px-5 md:px-8 py-20 md:py-24">
            <div className="max-w-2xl mb-10">
              <p className="font-mono text-[11px] text-teal tracking-[0.14em] mb-3">SECURITY</p>
              <h2 className="font-display text-[32px] md:text-[40px] leading-tight text-ink">Patient records deserve care.</h2>
              <p className="text-[15px] text-ink-soft mt-3">Each clinic&apos;s data is kept apart from every other clinic&apos;s, and every sign-in is checked on the server.</p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {SAFEGUARDS.map(([title, text]) => (
                <div key={title} className="border border-line rounded-xl p-5 bg-paper">
                  <span className="block w-6 h-0.5 bg-teal mb-4" />
                  <h3 className="text-[15px] font-semibold text-ink mb-1">{title}</h3>
                  <p className="text-[13px] leading-relaxed text-ink-soft">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---- Closing call to action */}
        <section className="landing-band">
          <div className="max-w-6xl mx-auto px-5 md:px-8 py-16 md:py-20 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div>
              <h2 className="font-display text-[30px] md:text-[38px] leading-tight">Ready when your front desk is.</h2>
              <p className="text-[15px] opacity-80 mt-2">{demo ? "Or try the demo first: it takes one click." : "Staff sign in with the account their clinic admin created."}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              {demo && (
                <a href="#demo" className="landing-band-btn text-[15px] font-medium rounded-md px-6 py-3">
                  Try the live demo
                </a>
              )}
              <Link href="/login" className={`${demo ? "landing-band-ghost" : "landing-band-btn"} text-[15px] font-medium rounded-md px-6 py-3`}>
                Sign in
              </Link>
              {canSetUp && (
                <Link href="/register" className="landing-band-ghost text-[15px] font-medium rounded-md px-6 py-3">
                  Set up a new clinic
                </Link>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="max-w-6xl mx-auto px-5 md:px-8 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-[13px] text-muted">
        <p>
          <span className="font-display text-[16px] text-ink">PulseSync</span> · clinic dashboard
        </p>
        <div className="flex gap-5">
          <Link href="/login" className="hover:text-ink">Staff sign in</Link>
          <Link href="/forgot-password" className="hover:text-ink">Forgot password</Link>
        </div>
      </footer>
    </div>
  );
}
