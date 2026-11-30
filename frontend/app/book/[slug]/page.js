"use client";

import { useCallback, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Field, { inputClass } from "../../components/Field";
import { api } from "../../lib/api";
import { doctorLabel } from "../../lib/format";
import { pt } from "../../lib/publicText";
import { useLoad } from "../../lib/useLoad";

// Public online booking page (no sign-in). Lives at /book/<clinic-address>.
export default function PublicBookingPage() {
  const { slug } = useParams();
  const fetcher = useCallback(() => api.publicClinic(slug), [slug]);
  const { data: clinic, error, loading } = useLoad(fetcher);

  if (loading) return <Shell><p className="text-sm text-muted text-center">Loading…</p></Shell>;
  if (error || !clinic) {
    return (
      <Shell>
        <div className="bg-card border border-line rounded-xl p-8 text-center">
          <p className="font-display text-[20px] text-ink mb-1">{pt("en").notFound}</p>
          <p className="text-sm text-muted">{error}</p>
        </div>
      </Shell>
    );
  }
  return <BookingForm key={clinic.name} slug={slug} clinic={clinic} />;
}

function Shell({ children }) {
  return (
    <div className="min-h-screen w-full bg-paper px-5 py-10">
      <div className="w-full max-w-xl mx-auto">{children}</div>
    </div>
  );
}

function BookingForm({ slug, clinic }) {
  const [lang, setLang] = useState(clinic.defaultLanguage === "hi" ? "hi" : "en");
  const t = pt(lang);

  const [mode, setMode] = useState("book"); // "book" | "waitlist"
  const [doctor, setDoctor] = useState("");
  const [date, setDate] = useState(clinic.today);
  const [to, setTo] = useState(clinic.today);
  const [slot, setSlot] = useState("");
  const [details, setDetails] = useState({ name: "", phone: "", email: "", reason: "", channel: "email", language: lang, consent: false, website: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);

  const locale = lang === "hi" ? "hi-IN" : "en-IN";
  const timeFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: clinic.timezone, hour: "2-digit", minute: "2-digit" }),
    [locale, clinic.timezone]
  );
  const lastDate = useMemo(() => {
    const d = new Date(`${clinic.today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + clinic.maxDaysAhead);
    return d.toISOString().slice(0, 10);
  }, [clinic.today, clinic.maxDaysAhead]);

  const slotsFetcher = useCallback(() => api.publicAvailability(slug, doctor, date), [slug, doctor, date]);
  const slots = useLoad(slotsFetcher, mode === "book" && Boolean(doctor && date));
  const anyFree = slots.data?.slots.some((s) => s.available);

  const set = (key) => (e) => setDetails({ ...details, [key]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const common = { name: details.name, phone: details.phone, email: details.email, channel: details.channel, language: details.language, consent: details.consent, website: details.website };
      if (mode === "book") {
        const res = await api.publicBook(slug, { ...common, doctor, scheduledAt: slot, reason: details.reason });
        setDone({ kind: "booked", ...res.appointment });
      } else {
        await api.publicJoinWaitlist(slug, { ...common, doctor: doctor || undefined, from: date, to, note: details.reason });
        setDone({ kind: "waitlist" });
      }
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const header = (
    <div className="text-center mb-6">
      <p className="font-display text-[28px] text-ink">{clinic.name}</p>
      <div className="pulse-rule mx-auto mt-3 mb-2" />
      {clinic.address && <p className="text-[13px] text-muted">{clinic.address}</p>}
    </div>
  );

  if (done) {
    return (
      <Shell>
        {header}
        <div className="bg-card border border-line rounded-xl p-8 text-center">
          <p className="font-display text-[22px] text-teal-deep mb-2">{done.kind === "booked" ? t.bookedTitle : t.joined}</p>
          {done.kind === "booked" && (
            <>
              <p className="text-sm text-ink mb-1">{done.when}</p>
              <p className="text-[13px] text-muted mb-4">{t.bookedWith} {done.doctor}</p>
              <p className="text-[13px] text-ink-soft">{t.bookedNote}</p>
            </>
          )}
          <button
            onClick={() => window.location.reload()}
            className="mt-6 text-sm text-teal underline"
          >
            {t.bookAnother}
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      {header}

      {clinic.notice && (
        <p className="text-[13px] text-ink-soft bg-sage-soft rounded-md px-4 py-3 mb-4">{clinic.notice}</p>
      )}

      <form onSubmit={submit} className="bg-card border border-line rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-[20px] text-ink">{mode === "book" ? t.bookTitle : t.joinWaitlist}</h1>
          <div className="flex gap-1" role="group" aria-label={t.language}>
            {[["en", "English"], ["hi", "हिन्दी"]].map(([code, label]) => (
              <button
                key={code}
                type="button"
                aria-pressed={lang === code}
                onClick={() => {
                  setLang(code);
                  setDetails((d) => ({ ...d, language: code }));
                }}
                className={`text-[12px] rounded-full px-3 py-1 border ${lang === code ? "bg-ink text-white border-ink" : "border-line text-ink-soft"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label={t.doctor}>
            <select
              required={mode === "book"}
              value={doctor}
              onChange={(e) => {
                setDoctor(e.target.value);
                setSlot("");
              }}
              className={inputClass}
            >
              <option value="">{mode === "book" ? t.chooseDoctor : t.anyDoctor}</option>
              {clinic.doctors.map((d) => (
                <option key={d._id} value={d._id}>{doctorLabel(d.name)}{d.specialization ? ` — ${d.specialization}` : ""}</option>
              ))}
            </select>
          </Field>
          <Field label={mode === "book" ? t.date : t.from}>
            <input
              required
              type="date"
              min={clinic.today}
              max={lastDate}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (to < e.target.value) setTo(e.target.value);
                setSlot("");
              }}
              className={inputClass}
            />
          </Field>
          {mode === "waitlist" && (
            <Field label={t.to}>
              <input required type="date" min={date} max={lastDate} value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
            </Field>
          )}
        </div>

        {mode === "book" && (
          <div>
            <p className="text-[12px] font-medium text-ink-soft mb-2">{t.time}</p>
            {!doctor && <p className="text-[13px] text-muted">{t.pickDateDoctor}</p>}
            {doctor && slots.loading && <p className="text-[13px] text-muted">{t.loadingTimes}</p>}
            {slots.error && <p role="alert" className="text-[13px] text-clay">{slots.error}</p>}
            {slots.data && slots.data.slots.length === 0 && <p className="text-[13px] text-muted">{t.notWorking}</p>}
            {slots.data && slots.data.slots.length > 0 && (
              <>
                {!anyFree && <p className="text-[13px] text-muted mb-2">{t.noTimes}</p>}
                <div className="flex flex-wrap gap-2" role="listbox" aria-label={t.time}>
                  {slots.data.slots.map((s) => (
                    <button
                      key={s.start}
                      type="button"
                      role="option"
                      aria-selected={slot === s.start}
                      disabled={!s.available}
                      onClick={() => setSlot(s.start)}
                      className={`font-mono text-[12px] rounded-md px-2.5 py-1.5 border ${
                        slot === s.start
                          ? "bg-teal text-white border-teal"
                          : s.available
                            ? "border-line text-ink-soft hover:bg-sage-soft"
                            : "border-line text-muted/60 line-through cursor-not-allowed bg-paper"
                      }`}
                    >
                      {timeFmt.format(new Date(s.start))}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <div className="border-t border-line pt-5 space-y-4">
          <p className="font-display text-[16px] text-ink">{t.yourDetails}</p>
          <Field label={t.name}>
            <input required minLength={2} maxLength={120} autoComplete="name" value={details.name} onChange={set("name")} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t.phone}>
              <input required type="tel" autoComplete="tel" value={details.phone} onChange={set("phone")} className={inputClass} placeholder={`${clinic.defaultCountryCode}…`} />
              <span className="block text-[11px] text-muted mt-1">{t.phoneHint}</span>
            </Field>
            <Field label={t.email}>
              <input required type="email" autoComplete="email" value={details.email} onChange={set("email")} className={inputClass} />
            </Field>
            <Field label={t.remindVia}>
              <select value={details.channel} onChange={set("channel")} className={inputClass}>
                <option value="email">{t.emailChannel}</option>
                <option value="whatsapp">{t.whatsapp}</option>
                <option value="sms">{t.sms}</option>
              </select>
            </Field>
            <Field label={t.messageLanguage}>
              <select value={details.language} onChange={set("language")} className={inputClass}>
                <option value="en">English</option>
                <option value="hi">हिन्दी</option>
              </select>
            </Field>
          </div>
          <Field label={t.reason}>
            <input maxLength={mode === "book" ? 500 : 300} value={details.reason} onChange={set("reason")} className={inputClass} />
          </Field>

          {/* Honeypot: hidden from people, filled in by simple bots */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>Website<input tabIndex={-1} autoComplete="off" value={details.website} onChange={set("website")} /></label>
          </div>

          <label className="flex items-start gap-2 text-[13px] text-ink-soft">
            <input
              type="checkbox"
              required
              checked={details.consent}
              onChange={(e) => setDetails({ ...details, consent: e.target.checked })}
              className="mt-1"
            />
            <span>{t.consent}</span>
          </label>
        </div>

        {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}

        <button
          type="submit"
          disabled={saving || (mode === "book" && !slot)}
          className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep disabled:opacity-50"
        >
          {saving ? t.submitting : mode === "book" ? t.submit : t.joinWaitlist}
        </button>
      </form>

      <div className="text-center mt-6">
        {mode === "book" ? (
          <>
            <p className="text-[13px] text-ink">{t.noSlotTitle}</p>
            <button type="button" onClick={() => { setMode("waitlist"); setError(""); }} className="text-[13px] text-teal underline">
              {t.joinWaitlist}
            </button>
          </>
        ) : (
          <button type="button" onClick={() => { setMode("book"); setError(""); }} className="text-[13px] text-teal underline">
            {t.bookTitle}
          </button>
        )}
        {clinic.phone && <p className="text-[12px] text-muted mt-3">{t.call} {clinic.phone}</p>}
      </div>
    </Shell>
  );
}
