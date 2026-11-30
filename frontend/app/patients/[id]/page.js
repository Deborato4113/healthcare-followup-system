"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PageHeader from "../../components/PageHeader";
import StatusPill from "../../components/StatusPill";
import StatusActions from "../../components/StatusActions";
import InvoiceStatus from "../../components/InvoiceStatus";
import BookingDialog from "../../components/BookingDialog";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";
import { ageFromDob, doctorLabel, useFormat } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { ErrorNote, Loading } from "../../components/State";

function Stat({ label, value, tone = "text-ink" }) {
  return (
    <div className="bg-card border border-line rounded-xl p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[32px] leading-none ${tone}`}>{value}</p>
    </div>
  );
}

function Chips({ items, tone, empty }) {
  if (!items || items.length === 0) return <p className="text-[13px] text-muted">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((x) => (
        <span key={x} className={`text-[12px] rounded px-2 py-0.5 ${tone}`}>{x}</span>
      ))}
    </div>
  );
}

export default function PatientProfilePage() {
  const { id } = useParams();
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const [booking, setBooking] = useState(false);
  const [actionError, setActionError] = useState("");

  const fetcher = useCallback(() => api.getPatientProfile(id), [id]);
  const { data, error, loading, reload } = useLoad(fetcher, ready && Boolean(user));
  const invoicesFetcher = useCallback(() => api.getInvoices({ patient: id }), [id]);
  const invoices = useLoad(invoicesFetcher, ready && Boolean(user));

  if (!ready || !user) return null;

  if (loading) return <Loading what="profile" className="px-4 md:px-10" />;
  if (error || !data) {
    return (
      <div className="px-10 py-10">
        <ErrorNote className="mb-4">{error || "Patient not found"}</ErrorNote>
        <p><Link href="/patients" className="text-teal underline text-sm">Back to patients</Link></p>
      </div>
    );
  }

  const { patient, appointments, visits, messages, stats, canSeeClinical } = data;
  const age = ageFromDob(patient.dob, fmt.todayYmd());
  const visitByAppointment = new Map(visits.map((v) => [String(v.appointment), v]));

  return (
    <div>
      <PageHeader
        eyebrow="PATIENT PROFILE"
        title={patient.name}
        description={[patient.phone, patient.email, age !== null ? `${age} yrs` : null, patient.gender !== "unspecified" ? patient.gender : null, patient.bloodGroup || null, patient.language === "hi" ? "Hindi messages" : null]
          .filter(Boolean)
          .join(" · ")}
        action={
          <div className="flex gap-2">
            <Link href="/patients" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Back</Link>
            <Link href={`/billing/new?patient=${patient._id}`} className="text-sm text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">New invoice</Link>
            <button onClick={() => setBooking(true)} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep">
              Book appointment
            </button>
          </div>
        }
      />

      <div className="px-10 py-8 space-y-8">
        {actionError && <ErrorNote>{actionError}</ErrorNote>}

        <div className="grid grid-cols-4 gap-4">
          <Stat label="APPOINTMENTS" value={stats.total} />
          <Stat label="COMPLETED" value={stats.completed} tone="text-teal-deep" />
          <Stat label="NO-SHOWS" value={stats.noShows} tone="text-clay" />
          <Stat label="NO-SHOW RATE" value={`${stats.noShowRatePercent}%`} tone="text-clay" />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="bg-card border border-line rounded-xl p-5">
            <p className="font-mono text-[11px] text-muted mb-3">ALLERGIES</p>
            <Chips items={patient.allergies} tone="bg-clay-soft text-clay" empty="None recorded" />
          </div>
          <div className="bg-card border border-line rounded-xl p-5">
            <p className="font-mono text-[11px] text-muted mb-3">CURRENT MEDICATIONS</p>
            <Chips items={patient.currentMedications} tone="bg-sage-soft text-teal-deep" empty="None recorded" />
          </div>
        </div>

        {patient.messagingOptOut && (
          <p className="text-sm text-clay bg-clay-soft rounded-xl px-5 py-3">
            This patient has opted out of messages{patient.optedOutAt ? ` on ${fmt.date(patient.optedOutAt)}` : ""}
            {patient.optedOutVia ? ` (via ${patient.optedOutVia})` : ""}. No reminders, follow-ups or feedback requests are sent.
            Edit the patient to change this.
          </p>
        )}

        {patient.notes && (
          <div className="bg-card border border-line rounded-xl p-5">
            <p className="font-mono text-[11px] text-muted mb-2">NOTES</p>
            <p className="text-sm text-ink-soft whitespace-pre-wrap">{patient.notes}</p>
          </div>
        )}

        <section>
          <h2 className="font-display text-[20px] text-ink mb-3">Appointments</h2>
          {appointments.length === 0 && <p className="text-sm text-muted">No appointments yet.</p>}
          <div className="space-y-3">
            {appointments.map((a) => {
              const visit = visitByAppointment.get(String(a._id));
              return (
                <div key={a._id} className="bg-card border border-line rounded-xl px-6 py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{fmt.dateTime(a.scheduledAt)}</p>
                    <p className="text-[13px] text-muted">
                      {doctorLabel(a.doctor?.name)}{a.reason ? ` · ${a.reason}` : ""}
                      {canSeeClinical && visit?.diagnosis ? ` · Dx: ${visit.diagnosis}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 flex-wrap justify-end">
                    <StatusPill status={a.status} />
                    {visit && canSeeClinical && (
                      <Link href={`/visits/${visit._id}`} className="text-[12px] font-medium text-teal hover:text-teal-deep">Open visit</Link>
                    )}
                    <StatusActions appointment={{ ...a, patient }} onChanged={reload} onError={setActionError} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-display text-[20px] text-ink">Billing</h2>
            {invoices.data && invoices.data.summary.outstanding > 0 && (
              <p className="text-sm text-clay">{fmt.minor(invoices.data.summary.outstanding)} still due</p>
            )}
          </div>
          {invoices.error && <p className="text-sm text-clay">{invoices.error}</p>}
          {invoices.data && invoices.data.invoices.length === 0 && <p className="text-sm text-muted">No invoices yet.</p>}
          <div className="space-y-3">
            {(invoices.data?.invoices || []).map((i) => (
              <Link key={i._id} href={`/billing/${i._id}`} className="bg-card border border-line rounded-xl px-6 py-4 flex items-center justify-between gap-4 hover:border-teal">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{i.number || "Draft invoice"}</p>
                  <p className="text-[13px] text-muted">{fmt.date(i.issueDate || i.createdAt)}</p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="font-mono text-sm">{fmt.minor(i.total)}</span>
                  <InvoiceStatus status={i.status} />
                </div>
              </Link>
            ))}
          </div>
        </section>

        {canSeeClinical && (
          <section>
            <h2 className="font-display text-[20px] text-ink mb-3">Visit history</h2>
            {visits.length === 0 && <p className="text-sm text-muted">No visit records yet.</p>}
            <div className="space-y-3">
              {visits.map((v) => (
                <Link
                  key={v._id}
                  href={`/visits/${v._id}`}
                  className="block bg-card border border-line rounded-xl px-6 py-4 hover:border-teal"
                >
                  <p className="text-sm font-medium text-ink">{fmt.date(v.visitDate)} · {doctorLabel(v.doctor?.name)}</p>
                  <p className="text-[13px] text-muted">
                    {v.diagnosis || v.complaint || "No diagnosis recorded"}
                    {v.prescriptions?.length ? ` · ${v.prescriptions.length} medicine${v.prescriptions.length > 1 ? "s" : ""}` : ""}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="font-display text-[20px] text-ink mb-3">Messages sent</h2>
          {messages.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
          <div className="bg-card border border-line rounded-xl divide-y divide-line">
            {messages.map((m, i) => (
              <div key={i} className="px-5 py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[12px] font-mono text-muted">
                    {fmt.dateTime(m.createdAt)} · {m.type?.replace("_", " ")} · {m.channel}
                  </p>
                  <p className="text-[13px] text-ink-soft truncate">{m.content}</p>
                  {m.errorMessage && <p className="text-[12px] text-clay">{m.errorMessage}</p>}
                </div>
                <span className={`text-[11px] rounded-full px-2 py-0.5 shrink-0 ${m.status === "sent" ? "bg-sage-soft text-teal-deep" : "bg-clay-soft text-clay"}`}>
                  {m.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {booking && (
        <BookingDialog
          initialPatient={patient._id}
          onClose={() => setBooking(false)}
          onDone={() => {
            setBooking(false);
            reload();
          }}
        />
      )}
    </div>
  );
}
