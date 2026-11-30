"use client";

import { useCallback, useState } from "react";
import { addDays, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import PageHeader from "../components/PageHeader";
import Field, { inputClass } from "../components/Field";
import { api } from "../lib/api";
import { useRequireRole } from "../lib/auth";
import { ErrorNote } from "../components/State";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SOURCE_LABELS = { staff: "Booked by staff", public: "Online booking page", waitlist: "From the waiting list", recurring: "Repeat visits" };
const CHANNEL_LABELS = { whatsapp: "WhatsApp", email: "Email", sms: "SMS" };

function Stat({ label, value, tone = "text-ink", hint }) {
  return (
    <div className="bg-card border border-line rounded-xl p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[30px] leading-none ${tone}`}>{value}</p>
      {hint && <p className="text-[12px] text-muted mt-2">{hint}</p>}
    </div>
  );
}

function Panel({ title, note, children, className = "" }) {
  return (
    <section className={`bg-card border border-line rounded-xl p-6 ${className}`}>
      <h2 className="font-display text-[18px] text-ink mb-1">{title}</h2>
      {note && <p className="text-[12px] text-muted mb-3">{note}</p>}
      <div className={note ? "" : "mt-3"}>{children}</div>
    </section>
  );
}

// Horizontal bars for a short list of labelled counts
function BarList({ rows, tone = "bg-teal" }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-3">
          <p className="text-[13px] text-ink-soft w-28 shrink-0 truncate" title={r.label}>{r.label}</p>
          <div className="flex-1 h-2 bg-paper rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${tone}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <p className="font-mono text-[12px] text-muted w-10 text-right">{r.value}</p>
        </div>
      ))}
    </div>
  );
}

// One column per day (or month): the stack shows completed, no-show, cancelled and still-open visits
function Timeline({ series, unit }) {
  if (series.length === 0) return <p className="text-sm text-muted">No appointments in this range.</p>;
  const max = Math.max(1, ...series.map((b) => b.total));
  const label = (b) => `${b.key}: ${b.total} appointment(s), ${b.completed} completed, ${b.noShow} no-show, ${b.cancelled} cancelled`;
  return (
    <div>
      <div className="flex items-end gap-[3px] h-40" role="img" aria-label={`Appointments by ${unit}. ${series.map(label).join(". ")}`}>
        {series.map((b) => {
          const open = b.total - b.completed - b.noShow - b.cancelled;
          const seg = (n, cls) => (n > 0 ? <div className={cls} style={{ height: `${(n / max) * 100}%` }} /> : null);
          return (
            <div key={b.key} title={label(b)} className="flex-1 min-w-[3px] h-full flex flex-col-reverse">
              {seg(b.completed, "bg-teal")}
              {seg(open, "bg-sage-soft")}
              {seg(b.noShow, "bg-clay")}
              {seg(b.cancelled, "bg-line")}
            </div>
          );
        })}
      </div>
      <div className="flex justify-between font-mono text-[11px] text-muted mt-2">
        <span>{series[0].key}</span>
        <span>{series[series.length - 1].key}</span>
      </div>
      <div className="flex flex-wrap gap-4 mt-3 text-[12px] text-ink-soft">
        <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-teal mr-1.5" />Completed</span>
        <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-sage-soft mr-1.5 border border-line" />Not yet / confirmed</span>
        <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-clay mr-1.5" />No-show</span>
        <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-line mr-1.5" />Cancelled</span>
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const { user, ready, allowed } = useRequireRole("admin", "doctor", "receptionist", "staff");
  const fmt = useFormat();
  const today = fmt.todayYmd();
  const [range, setRange] = useState({ from: addDays(today, -29), to: today });
  const [doctor, setDoctor] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const enabled = ready && allowed;

  const overviewFetcher = useCallback(() => api.getAnalyticsOverview({ ...range, doctor }), [range, doctor]);
  const feedbackFetcher = useCallback(() => api.getFeedback(range), [range]);
  const doctorsFetcher = useCallback(() => api.getDoctors(), []);
  const overview = useLoad(overviewFetcher, enabled);
  const feedback = useLoad(feedbackFetcher, enabled);
  const doctors = useLoad(doctorsFetcher, enabled);

  if (!ready || !user || !allowed) return null;
  const o = overview.data;
  const presets = [
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "Last 30 days", from: addDays(today, -29), to: today },
    { label: "Last 90 days", from: addDays(today, -89), to: today },
    { label: "This year", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];

  async function exportAppointments() {
    setExporting(true);
    setExportError("");
    try {
      await api.downloadExport("appointments", { ...range, doctor });
    } catch (err) {
      setExportError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const hourRows = o ? o.appointments.byHour.map((value, h) => ({ label: `${String(h).padStart(2, "0")}:00`, value })).filter((r) => r.value > 0) : [];
  const rem = o?.reminders;

  return (
    <div>
      <PageHeader
        eyebrow="CLINIC HEALTH"
        title="Analytics"
        description={`How the clinic is doing: attendance, busy times, reminders and patient feedback. Dates are in ${fmt.timezone}.`}
        action={
          user.role === "admin" && (
            <button onClick={exportAppointments} disabled={exporting} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft disabled:opacity-60">
              {exporting ? "Preparing…" : "Download appointments (CSV)"}
            </button>
          )
        }
      />

      <div className="px-10 py-8 space-y-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From">
            <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className={inputClass} />
          </Field>
          <Field label="Doctor">
            <select value={doctor} onChange={(e) => setDoctor(e.target.value)} className={inputClass}>
              <option value="">All doctors</option>
              {(doctors.data || []).filter((d) => ["admin", "doctor"].includes(d.role)).map((d) => (
                <option key={d._id} value={d._id}>{d.name}</option>
              ))}
            </select>
          </Field>
          <div className="flex flex-wrap gap-2 pb-0.5">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setRange({ from: p.from, to: p.to })}
                className={`text-[12px] border rounded-md px-3 py-2 ${range.from === p.from && range.to === p.to ? "bg-sage-soft border-teal text-teal-deep" : "border-line text-ink-soft hover:bg-card"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {(overview.error || exportError) && <ErrorNote>{overview.error || exportError}</ErrorNote>}
        {overview.loading && <p className="text-sm text-muted">Working it out…</p>}

        {o && (
          <>
            <div className="grid grid-cols-4 gap-4">
              <Stat label="APPOINTMENTS" value={o.appointments.total} hint={`${o.appointments.completed} completed`} />
              <Stat label="NO-SHOW RATE" value={`${o.appointments.noShowRatePercent}%`} tone="text-clay" hint="No-shows ÷ (completed + no-shows)" />
              <Stat label="CANCELLED" value={`${o.appointments.cancellationRatePercent}%`} hint={`${o.appointments.cancelled} appointment(s)`} />
              <Stat
                label="PATIENT RATING"
                value={o.feedback.count ? `${o.feedback.average.toFixed(1)} / 5` : "–"}
                tone="text-amber"
                hint={`${o.feedback.count} response(s)`}
              />
              <Stat label="NEW PATIENTS" value={o.patients.new} hint={`${o.patients.total} in total`} />
              <Stat label="PATIENTS SEEN" value={o.patients.seen} hint="With at least one visit booked" />
              <Stat label="RETURNING" value={o.patients.returning} hint="Booked twice or more in this range" />
              <Stat label="MESSAGES DELIVERED" value={o.messages.total ? `${o.messages.deliveredPercent}%` : "–"} tone="text-teal-deep" hint={`${o.messages.total} sent`} />
            </div>

            <Panel title={`Appointments by ${o.appointments.seriesUnit}`} note="The day of the appointment, not the day it was booked.">
              <Timeline series={o.appointments.series} unit={o.appointments.seriesUnit} />
            </Panel>

            <div className="grid grid-cols-2 gap-6">
              <Panel title="Busiest days" note="Appointments that were not cancelled.">
                <BarList rows={WEEKDAYS.map((label, i) => ({ label, value: o.appointments.byWeekday[i] }))} />
              </Panel>
              <Panel title="Busiest hours" note="By the start time of the appointment.">
                {hourRows.length ? <BarList rows={hourRows} /> : <p className="text-sm text-muted">No appointments in this range.</p>}
              </Panel>

              <Panel title="Do reminders work?" note="No-show rate of visits that were reminded the day before, against those that were not.">
                {rem.remindedVisits + rem.notRemindedVisits === 0 ? (
                  <p className="text-sm text-muted">No completed visits or no-shows in this range yet.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="font-display text-[30px] text-teal-deep leading-none">{rem.noShowRatePercentReminded}%</p>
                      <p className="text-[12px] text-muted mt-2">With a reminder ({rem.remindedVisits} visits)</p>
                    </div>
                    <div>
                      <p className="font-display text-[30px] text-clay leading-none">{rem.noShowRatePercentNotReminded}%</p>
                      <p className="text-[12px] text-muted mt-2">Without ({rem.notRemindedVisits} visits)</p>
                    </div>
                  </div>
                )}
              </Panel>
              <Panel title="How patients book" note="Appointments in this range, by where they came from.">
                {Object.keys(o.appointments.bySource).length ? (
                  <BarList rows={Object.entries(o.appointments.bySource).map(([k, v]) => ({ label: SOURCE_LABELS[k] || k, value: v }))} />
                ) : (
                  <p className="text-sm text-muted">No appointments in this range.</p>
                )}
              </Panel>
            </div>

            <Panel title="By doctor">
              {o.doctors.length === 0 ? (
                <p className="text-sm text-muted">No appointments in this range.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-[12px] text-muted font-mono">
                    <tr>
                      <th className="py-2 font-normal">DOCTOR</th>
                      <th className="py-2 font-normal text-right">BOOKED</th>
                      <th className="py-2 font-normal text-right">COMPLETED</th>
                      <th className="py-2 font-normal text-right">NO-SHOWS</th>
                      <th className="py-2 font-normal text-right">NO-SHOW RATE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {o.doctors.map((d) => (
                      <tr key={d.doctor}>
                        <td className="py-2 text-ink">{d.name}</td>
                        <td className="py-2 text-right font-mono">{d.total}</td>
                        <td className="py-2 text-right font-mono">{d.completed}</td>
                        <td className="py-2 text-right font-mono">{d.noShow}</td>
                        <td className="py-2 text-right font-mono">{d.noShowRatePercent}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            {o.messages.total > 0 && (
              <Panel title="Message delivery" note="Reminders, confirmations and invoices sent in this range.">
                <table className="w-full text-sm">
                  <thead className="text-left text-[12px] text-muted font-mono">
                    <tr>
                      <th className="py-2 font-normal">CHANNEL</th>
                      <th className="py-2 font-normal text-right">SENT</th>
                      <th className="py-2 font-normal text-right">DELIVERED</th>
                      <th className="py-2 font-normal text-right">READ</th>
                      <th className="py-2 font-normal text-right">FAILED</th>
                      <th className="py-2 font-normal text-right">NO RECEIPT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {Object.entries(o.messages.byChannel).map(([ch, c]) => (
                      <tr key={ch}>
                        <td className="py-2 text-ink">{CHANNEL_LABELS[ch] || ch}</td>
                        <td className="py-2 text-right font-mono">{c.total - (c.skipped || 0)}</td>
                        <td className="py-2 text-right font-mono">{c.delivered || 0}</td>
                        <td className="py-2 text-right font-mono">{c.read || 0}</td>
                        <td className="py-2 text-right font-mono">{c.failed || 0}</td>
                        <td className="py-2 text-right font-mono">{c.sent || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
          </>
        )}

        {feedback.data && (
          <div className="mt-10">
            <h2 className="font-display text-[22px] text-ink mb-1">Patient feedback</h2>
            <p className="text-sm text-muted mb-4">Ratings patients leave after a completed visit (same date range as above).</p>

            {feedback.data.summary.count === 0 ? (
              <p className="text-sm text-muted">No feedback yet. Requests go out a couple of hours after each completed visit.</p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-4 mb-4">
                  <div className="bg-card border border-line rounded-xl p-6">
                    <p className="font-mono text-[11px] text-muted mb-2">AVERAGE RATING</p>
                    <p className="font-display text-[40px] text-amber leading-none">{feedback.data.summary.average.toFixed(1)}<span className="text-[18px] text-muted"> / 5</span></p>
                    <p className="text-[12px] text-muted mt-2">{feedback.data.summary.count} response(s)</p>
                  </div>
                  <div className="bg-card border border-line rounded-xl p-6 col-span-2">
                    <p className="font-mono text-[11px] text-muted mb-3">RATINGS</p>
                    <div className="space-y-2">
                      {[5, 4, 3, 2, 1].map((n) => {
                        const count = feedback.data.summary.stars[n] || 0;
                        return (
                          <div key={n} className="flex items-center gap-3">
                            <span className="text-[13px] text-ink-soft w-8">{n} ★</span>
                            <div className="flex-1 h-2 bg-paper rounded-full overflow-hidden">
                              <div className="h-full bg-amber rounded-full" style={{ width: `${(count / feedback.data.summary.count) * 100}%` }} />
                            </div>
                            <span className="font-mono text-[12px] text-muted w-8 text-right">{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {feedback.data.summary.doctors.length > 1 && (
                  <div className="bg-card border border-line rounded-xl p-6 mb-4">
                    <p className="font-mono text-[11px] text-muted mb-3">BY DOCTOR</p>
                    {feedback.data.summary.doctors.map((d) => (
                      <p key={d.doctor} className="flex justify-between text-sm py-1">
                        <span className="text-ink">{d.name}</span>
                        <span className="text-ink-soft">{d.average.toFixed(1)} ★ <span className="text-muted">({d.count})</span></span>
                      </p>
                    ))}
                  </div>
                )}

                <div className="bg-card border border-line rounded-xl divide-y divide-line">
                  {feedback.data.items.filter((f) => f.comment).slice(0, 20).map((f) => (
                    <div key={f._id} className="px-5 py-3">
                      <p className="text-[12px] text-muted">
                        {"★".repeat(f.rating)}{"☆".repeat(5 - f.rating)} · {f.patient?.name || "Patient"} · {f.doctor?.name || "Doctor"} · {fmt.date(f.createdAt)}
                      </p>
                      <p className="text-sm text-ink-soft mt-0.5">{f.comment}</p>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {feedback.error && <p role="alert" className="text-sm text-clay mt-6">{feedback.error}</p>}
      </div>
    </div>
  );
}
