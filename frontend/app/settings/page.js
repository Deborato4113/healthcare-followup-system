"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import HoursEditor from "../components/HoursEditor";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { useLoad } from "../lib/useLoad";
import { ErrorNote, Loading } from "../components/State";

function timezoneList() {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
}

const TABS = [
  { key: "clinic", label: "Clinic" },
  { key: "booking", label: "Booking" },
  { key: "messages", label: "Messages" },
  { key: "billing", label: "Billing" },
  { key: "security", label: "Security" },
];

function SettingsForm({ initial, regions, onSaved }) {
  // A link such as /settings#booking opens that tab. (This form only renders in the browser, after the data has loaded.)
  const [tab, setTab] = useState(() => {
    const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    return TABS.some((t) => t.key === h) ? h : "clinic";
  });
  const pickTab = (key) => {
    setTab(key);
    window.history.replaceState(null, "", `#${key}`);
  };
  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.key === tab);
    const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!move && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const target = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + move + TABS.length) % TABS.length;
    pickTab(TABS[target].key);
    document.getElementById(`tab-${TABS[target].key}`)?.focus();
  };

  const [form, setForm] = useState({
    name: initial.name || "",
    phone: initial.phone || "",
    email: initial.email || "",
    address: initial.address || "",
    country: initial.country || "IN",
    timezone: initial.timezone,
    currency: initial.currency,
    defaultCountryCode: initial.defaultCountryCode,
    slotMinutes: String(initial.settings.slotMinutes),
    reminderHoursBefore: String(initial.settings.reminderHoursBefore),
    followUpDaysAfter: String(initial.settings.followUpDaysAfter),
    noShowGraceHours: String(initial.settings.noShowGraceHours),
    defaultLanguage: initial.settings.defaultLanguage || "en",
    feedbackEnabled: initial.settings.feedbackEnabled !== false,
    feedbackHoursAfter: String(initial.settings.feedbackHoursAfter ?? 2),
    slug: initial.slug || "",
    bookingEnabled: Boolean(initial.publicBooking?.enabled),
    maxDaysAhead: String(initial.publicBooking?.maxDaysAhead ?? 30),
    minNoticeHours: String(initial.publicBooking?.minNoticeHours ?? 2),
    notice: initial.publicBooking?.notice || "",
  });
  const b = initial.billing || {};
  const [bill, setBill] = useState({
    taxName: b.taxName || "Tax",
    taxId: b.taxId || "",
    gstSplit: Boolean(b.gstSplit),
    invoicePrefix: b.invoicePrefix || "INV",
    dueDays: String(b.dueDays ?? 0),
    paymentInstructions: b.paymentInstructions || "",
    terms: b.terms || "",
    defaultService: b.defaultService || "",
    rpEnabled: Boolean(b.onlinePayments?.enabled),
    rpKeyId: b.onlinePayments?.keyId || "",
    rpKeySecret: "",
    rpWebhookSecret: "",
    rpClear: false,
  });
  const servicesFetcher = useCallback(() => api.getServices(true), []);
  const services = useLoad(servicesFetcher);
  const setB = (key) => (e) => {
    setBill({ ...bill, [key]: e.target.value });
    setSaved(false);
  };
  const setBCheck = (key) => (e) => {
    setBill({ ...bill, [key]: e.target.checked });
    setSaved(false);
  };
  const webhookUrl = `${process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:5000/api"}/webhooks/razorpay/${initial._id}`;
  const [hookCopied, setHookCopied] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hours, setHours] = useState(initial.settings.workingHours.map((h) => ({ ...h })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    setSaved(false);
  };

  // Picking a country offers that region's defaults (still editable afterwards)
  function pickCountry(e) {
    const region = regions.find((r) => r.code === e.target.value);
    setSaved(false);
    setForm({
      ...form,
      country: e.target.value,
      ...(region ? { timezone: region.timezone, currency: region.currency, defaultCountryCode: region.callingCode } : {}),
    });
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await api.updateClinic({
        name: form.name,
        phone: form.phone,
        email: form.email,
        address: form.address,
        country: form.country,
        timezone: form.timezone,
        currency: form.currency.toUpperCase(),
        defaultCountryCode: form.defaultCountryCode,
        slug: form.slug,
        publicBooking: {
          enabled: form.bookingEnabled,
          maxDaysAhead: Number(form.maxDaysAhead),
          minNoticeHours: Number(form.minNoticeHours),
          notice: form.notice,
        },
        billing: {
          taxName: bill.taxName,
          taxId: bill.taxId,
          ...(form.country === "IN" ? { gstSplit: bill.gstSplit } : {}),
          invoicePrefix: bill.invoicePrefix,
          dueDays: Number(bill.dueDays),
          paymentInstructions: bill.paymentInstructions,
          terms: bill.terms,
          defaultService: bill.defaultService,
          onlinePayments: bill.rpClear
            ? { clear: true }
            : {
                enabled: bill.rpEnabled,
                keyId: bill.rpKeyId,
                ...(bill.rpKeySecret ? { keySecret: bill.rpKeySecret } : {}),
                ...(bill.rpWebhookSecret ? { webhookSecret: bill.rpWebhookSecret } : {}),
              },
        },
        settings: {
          defaultLanguage: form.defaultLanguage,
          feedbackEnabled: form.feedbackEnabled,
          feedbackHoursAfter: Number(form.feedbackHoursAfter),
          slotMinutes: Number(form.slotMinutes),
          reminderHoursBefore: Number(form.reminderHoursBefore),
          followUpDaysAfter: Number(form.followUpDaysAfter),
          noShowGraceHours: Number(form.noShowGraceHours),
          workingHours: hours,
        },
      });
      await onSaved();
      setBill((cur) => ({ ...cur, rpKeySecret: "", rpWebhookSecret: "", ...(cur.rpClear ? { rpClear: false, rpEnabled: false, rpKeyId: "" } : {}) }));
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="px-4 md:px-10 py-6 md:py-8 space-y-6 max-w-4xl">
      <div role="tablist" aria-label="Settings sections" onKeyDown={onTabKey} className="flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls="settings-panel"
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => pickTab(t.key)}
            className={`text-sm px-4 py-2.5 -mb-px border-b-2 whitespace-nowrap transition-colors ${
              tab === t.key ? "border-teal text-teal-deep font-medium" : "border-transparent text-ink-soft hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="settings-panel" aria-labelledby={`tab-${tab}`} className="space-y-6">
      {tab === "clinic" && (
        <div className="space-y-6">
      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
        <p className="col-span-2 font-display text-[18px] text-ink">Clinic details</p>
        <Field label="Clinic name">
          <input required maxLength={120} value={form.name} onChange={set("name")} className={inputClass} />
        </Field>
        <Field label="Phone">
          <input value={form.phone} onChange={set("phone")} className={inputClass} />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email} onChange={set("email")} className={inputClass} />
        </Field>
        <Field label="Address (printed on prescriptions)">
          <input value={form.address} onChange={set("address")} className={inputClass} />
        </Field>
      </section>

      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
        <p className="col-span-2 font-display text-[18px] text-ink">Region</p>
        <Field label="Country (fills in the defaults below)">
          <select value={form.country} onChange={pickCountry} className={inputClass}>
            {regions.map((r) => (
              <option key={r.code} value={r.code}>{r.name}</option>
            ))}
            {!regions.some((r) => r.code === form.country) && <option value={form.country}>{form.country}</option>}
          </select>
        </Field>
        <Field label="Timezone">
          <input list="tz-list" required value={form.timezone} onChange={set("timezone")} className={inputClass} />
          <datalist id="tz-list">
            {timezoneList().map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Field>
        <Field label="Currency (3-letter code)">
          <input required maxLength={3} value={form.currency} onChange={set("currency")} className={`${inputClass} uppercase`} />
        </Field>
        <Field label="Phone country code">
          <input required value={form.defaultCountryCode} onChange={set("defaultCountryCode")} className={inputClass} placeholder="+91" />
        </Field>
      </section>

      <section className="bg-card border border-line rounded-xl p-6">
        <p className="font-display text-[18px] text-ink mb-1">Working hours</p>
        <p className="text-[13px] text-muted mb-4">Doctors follow these unless they set their own on the Doctors page.</p>
        <HoursEditor value={hours} onChange={(h) => { setHours(h); setSaved(false); }} />
      </section>
        </div>
      )}

      {tab === "booking" && (
        <div className="space-y-6">
      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-4 gap-4">
        <p className="col-span-4 font-display text-[18px] text-ink">Booking &amp; reminders</p>
        <Field label="Appointment length (min)">
          <input type="number" min={5} max={120} required value={form.slotMinutes} onChange={set("slotMinutes")} className={inputClass} />
        </Field>
        <Field label="Remind (hours before)">
          <input type="number" min={1} max={168} required value={form.reminderHoursBefore} onChange={set("reminderHoursBefore")} className={inputClass} />
        </Field>
        <Field label="Follow-up (days after)">
          <input type="number" min={1} max={60} required value={form.followUpDaysAfter} onChange={set("followUpDaysAfter")} className={inputClass} />
        </Field>
        <Field label="No-show after (hours)">
          <input type="number" min={1} max={72} required value={form.noShowGraceHours} onChange={set("noShowGraceHours")} className={inputClass} />
        </Field>
      </section>

      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-3 gap-4">
        <p className="col-span-3 font-display text-[18px] text-ink">Online booking page</p>
        <Field label="Page address" className="col-span-2">
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-muted font-mono">/book/</span>
            <input value={form.slug} onChange={set("slug")} maxLength={40} className={inputClass} placeholder="sunrise-clinic" />
          </div>
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink-soft pt-6">
          <input
            type="checkbox"
            checked={form.bookingEnabled}
            onChange={(e) => {
              setForm({ ...form, bookingEnabled: e.target.checked });
              setSaved(false);
            }}
          />
          Accept online bookings
        </label>
        <Field label="Book up to (days ahead)">
          <input type="number" min={1} max={180} required value={form.maxDaysAhead} onChange={set("maxDaysAhead")} className={inputClass} />
        </Field>
        <Field label="Minimum notice (hours)">
          <input type="number" min={0} max={72} required value={form.minNoticeHours} onChange={set("minNoticeHours")} className={inputClass} />
        </Field>
        <div />
        <Field label="Notice shown at the top of the page (optional)" className="col-span-3">
          <input maxLength={300} value={form.notice} onChange={set("notice")} className={inputClass} placeholder="For emergencies please call us directly." />
        </Field>
        {initial.slug && form.slug === initial.slug && (
          <div className="col-span-3 flex items-center gap-3 text-[13px] text-ink-soft">
            <span className="font-mono">/book/{initial.slug}</span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${window.location.origin}/book/${initial.slug}`);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
              className="text-teal underline"
            >
              {copied ? "Link copied" : "Copy full link"}
            </button>
            <span className="text-muted">Share it on your website, Google profile or in messages.</span>
          </div>
        )}
      </section>
        </div>
      )}

      {tab === "messages" && (
        <div className="space-y-6">
      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-3 gap-4">
        <p className="col-span-3 font-display text-[18px] text-ink">Messages &amp; feedback</p>
        <Field label="Default message language for new patients">
          <select value={form.defaultLanguage} onChange={set("defaultLanguage")} className={inputClass}>
            <option value="en">English</option>
            <option value="hi">हिन्दी (Hindi)</option>
          </select>
        </Field>
        <Field label="Ask for feedback (hours after visit)">
          <input type="number" min={1} max={72} required value={form.feedbackHoursAfter} onChange={set("feedbackHoursAfter")} className={inputClass} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink-soft pt-6">
          <input
            type="checkbox"
            checked={form.feedbackEnabled}
            onChange={(e) => {
              setForm({ ...form, feedbackEnabled: e.target.checked });
              setSaved(false);
            }}
          />
          Send feedback requests
        </label>
        <p className="col-span-3 text-[12px] text-muted">
          Each patient&apos;s own language is set on their record. Patients can reply STOP on WhatsApp, or use the link at the bottom of emails, to stop all messages.
        </p>
      </section>
        </div>
      )}

      {tab === "billing" && (
        <div className="space-y-6">
      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-3 gap-4">
        <p className="col-span-3 font-display text-[18px] text-ink">Billing &amp; invoices</p>
        <Field label="Tax name on invoices">
          <input maxLength={20} value={bill.taxName} onChange={setB("taxName")} className={inputClass} placeholder="GST" />
        </Field>
        <Field label={form.country === "IN" ? "GSTIN (leave empty if not registered)" : "Tax registration number"}>
          <input maxLength={40} value={bill.taxId} onChange={setB("taxId")} className={`${inputClass} uppercase`} placeholder={form.country === "IN" ? "22AAAAA0000A1Z5" : ""} />
        </Field>
        <Field label="Invoice number prefix">
          <input maxLength={4} value={bill.invoicePrefix} onChange={setB("invoicePrefix")} className={`${inputClass} uppercase`} placeholder="INV" />
        </Field>
        <Field label="Payment due (days after invoice)">
          <input type="number" min={0} max={365} required value={bill.dueDays} onChange={setB("dueDays")} className={inputClass} />
        </Field>
        <Field label="Price list item filled in on new invoices">
          <select value={bill.defaultService} onChange={setB("defaultService")} className={inputClass}>
            <option value="">None</option>
            {(services.data || []).filter((x) => x.active).map((x) => (
              <option key={x._id} value={x._id}>{x.name}</option>
            ))}
          </select>
        </Field>
        {form.country === "IN" ? (
          <label className="flex items-center gap-2 text-sm text-ink-soft pt-6">
            <input type="checkbox" checked={bill.gstSplit} onChange={setBCheck("gstSplit")} />
            Show CGST / SGST / IGST on invoices
          </label>
        ) : (
          <div />
        )}
        <Field label="How patients can pay (printed on invoices, e.g. your UPI ID or bank details)" className="col-span-3">
          <textarea rows={2} maxLength={500} value={bill.paymentInstructions} onChange={setB("paymentInstructions")} className={inputClass} />
        </Field>
        <Field label="Terms (printed at the bottom of invoices, optional)" className="col-span-3">
          <textarea rows={2} maxLength={500} value={bill.terms} onChange={setB("terms")} className={inputClass} />
        </Field>
        <p className="col-span-3 text-[12px] text-muted">
          Manage services and prices on the <Link href="/billing/services" className="text-teal underline">price list</Link>. Medical services are often exempt from GST; check with your accountant what applies to your clinic.
        </p>
      </section>

      <section className="bg-card border border-line rounded-xl p-6 grid grid-cols-2 gap-4">
        <p className="col-span-2 font-display text-[18px] text-ink">Online payments (Razorpay)</p>
        <p className="col-span-2 text-[13px] text-muted">
          Patients pay from the link in the invoice email, by UPI, card or net banking. The money goes straight to your own Razorpay account.
          Get your keys in the Razorpay dashboard under Settings → API keys. Use test keys (rzp_test_…) until you have tried it.
        </p>
        <Field label="Key ID">
          <input value={bill.rpKeyId} onChange={setB("rpKeyId")} maxLength={60} autoComplete="off" className={`${inputClass} font-mono`} placeholder="rzp_test_…" disabled={bill.rpClear} />
        </Field>
        <Field label={b.onlinePayments?.keySet ? "Key Secret (saved, type to replace)" : "Key Secret"}>
          <input type="password" value={bill.rpKeySecret} onChange={setB("rpKeySecret")} maxLength={100} autoComplete="new-password" className={`${inputClass} font-mono`} placeholder={b.onlinePayments?.keySet ? "••••••••••••" : ""} disabled={bill.rpClear} />
        </Field>
        <Field label={b.onlinePayments?.webhookSet ? "Webhook secret (saved, type to replace)" : "Webhook secret"}>
          <input type="password" value={bill.rpWebhookSecret} onChange={setB("rpWebhookSecret")} maxLength={100} autoComplete="new-password" className={`${inputClass} font-mono`} placeholder={b.onlinePayments?.webhookSet ? "••••••••••••" : ""} disabled={bill.rpClear} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink-soft pt-6">
          <input type="checkbox" checked={bill.rpEnabled && !bill.rpClear} disabled={bill.rpClear} onChange={setBCheck("rpEnabled")} />
          Let patients pay online
        </label>
        <div className="col-span-2 text-[12px] text-muted space-y-1">
          <p>
            Webhook (so payments are recorded even if the patient closes the page): in Razorpay go to Settings → Webhooks, add the address below, choose the events
            <span className="font-mono"> payment.captured</span> and <span className="font-mono">order.paid</span>, and type any secret you like there and here.
            Razorpay can only reach a public address, so use this once your backend is online.
          </p>
          <p className="flex items-center gap-3">
            <span className="font-mono text-ink-soft break-all">{webhookUrl}</span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(webhookUrl);
                  setHookCopied(true);
                } catch {
                  setHookCopied(false);
                }
              }}
              className="text-teal underline shrink-0"
            >
              {hookCopied ? "Copied" : "Copy"}
            </button>
          </p>
        </div>
        {(b.onlinePayments?.keySet || b.onlinePayments?.webhookSet) && (
          <label className="col-span-2 flex items-center gap-2 text-[13px] text-clay">
            <input type="checkbox" checked={bill.rpClear} onChange={setBCheck("rpClear")} />
            Remove my saved Razorpay keys and turn online payments off
          </label>
        )}
      </section>
        </div>
      )}

      {tab === "security" && (
        <div className="space-y-3">
          {[
            ["Your own sign-in", "Change your password, turn on two-step sign-in, or sign out of every device.", "/account", "Open account"],
            ["Your team's sign-ins", "Turn off two-step sign-in for someone who lost their phone, or sign a person out everywhere.", "/doctors", "Open doctors"],
            ["Who did what", "Every change to a patient, appointment, invoice or setting, with the person and time.", "/audit", "Open audit log"],
            ["Reminders and backups", "The background jobs that send reminders and make the nightly encrypted backup, with a Retry button for failures.", "/jobs", "Open background jobs"],
          ].map(([title, text, href, cta]) => (
            <section key={href} className="bg-card border border-line rounded-xl p-5 md:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="font-display text-[18px] text-ink">{title}</p>
                <p className="text-[13px] text-muted mt-1 max-w-xl">{text}</p>
              </div>
              <Link href={href} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft shrink-0 self-start sm:self-auto">{cta}</Link>
            </section>
          ))}
        </div>
      )}
      </div>

      {tab !== "security" && (
        <div className="sticky bottom-0 z-10 -mx-4 md:mx-0 px-4 md:px-0 py-3 bg-paper border-t border-line md:border-0 space-y-2">
          <ErrorNote>{error}</ErrorNote>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className="bg-teal text-white text-sm font-medium rounded-md px-5 py-2.5 hover:bg-teal-deep disabled:opacity-60">
              {saving ? "Saving…" : "Save settings"}
            </button>
            {saved && <span role="status" className="text-[13px] text-teal-deep">Saved.</span>}
            <span className="text-[12px] text-muted hidden sm:inline">Applies to every tab.</span>
          </div>
        </div>
      )}
    </form>
  );
}

export default function SettingsPage() {
  const { user, ready, allowed, refreshUser } = useRequireRole("admin");
  const enabled = ready && allowed;

  const clinicFetcher = useCallback(() => api.getClinic(), []);
  const regionsFetcher = useCallback(() => api.regions(), []);
  const clinic = useLoad(clinicFetcher, enabled);
  const regions = useLoad(regionsFetcher, enabled);

  if (!ready || !user || !allowed) return null;

  return (
    <div>
      <PageHeader
        eyebrow="ADMIN"
        title="Clinic settings"
        description="Clinic details, booking, messages, billing and security. Changes in every tab are saved together."
      />
      {(clinic.loading || regions.loading) && <Loading what="settings" className="px-4 md:px-10" />}
      {(clinic.error || regions.error) && (
        <div className="px-4 md:px-10 py-6">
          <ErrorNote onRetry={() => (clinic.reload(), regions.reload())}>{clinic.error || regions.error}</ErrorNote>
        </div>
      )}
      {clinic.data && regions.data && (
        <SettingsForm initial={clinic.data} regions={regions.data} onSaved={refreshUser} />
      )}
    </div>
  );
}
