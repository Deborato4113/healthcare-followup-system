"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { can } from "./lib/permissions";
import PageHeader from "./components/PageHeader";
import StatusPill from "./components/StatusPill";
import StatusActions from "./components/StatusActions";
import SourceTag from "./components/SourceTag";
import SetupChecklist from "./components/SetupChecklist";
import BookingDialog from "./components/BookingDialog";
import { Empty, ErrorNote, Loading } from "./components/State";
import { api } from "./lib/api";
import { useAuth, useRequireAuth } from "./lib/auth";
import Landing from "./components/Landing";
import { doctorLabel, useFormat } from "./lib/format";
import { useLoad } from "./lib/useLoad";

const REFRESH_MS = 60 * 1000;

function Tile({ label, value, tone = "text-ink", hint }) {
  return (
    <div className="bg-card border border-line rounded-xl p-4 md:p-5">
      <p className="font-mono text-[11px] text-muted mb-2">{label}</p>
      <p className={`font-display text-[30px] leading-none ${tone}`}>{value}</p>
      {hint && <p className="text-[12px] text-muted mt-2">{hint}</p>}
    </div>
  );
}

function LinkTile({ href, label, value, hint }) {
  return (
    <Link href={href} className="block bg-card border border-line rounded-xl p-4 hover:border-teal transition-colors">
      <p className="font-mono text-[11px] text-muted mb-1">{label}</p>
      <p className="font-display text-[22px] leading-none text-ink">{value}</p>
      <p className="text-[12px] text-muted mt-1.5">{hint}</p>
    </Link>
  );
}

// Today screen for signed-in staff
function TodayScreen() {
  const { user, ready } = useRequireAuth();
  const router = useRouter();
  const fmt = useFormat();
  const [actionError, setActionError] = useState("");
  const [booking, setBooking] = useState(null); // a patient id to book for, "" for anyone, null = closed
  const hasSchedule = Boolean(user && can(user.role, "appointments.read"));
  const { data, error, loading, reload } = useLoad(api.getToday, ready && hasSchedule);

  // Accountants have no schedule: their home is the invoice list
  useEffect(() => {
    if (ready && user && !hasSchedule) router.replace("/billing");
  }, [ready, user, hasSchedule, router]);

  // Keep the screen current while it is open (patients arrive, bookings come in): every minute, only when visible
  useEffect(() => {
    if (!ready || !hasSchedule) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [ready, hasSchedule, reload]);

  const onChanged = useCallback(() => reload(), [reload]);

  if (!ready || !user || !hasSchedule) return null;

  const counts = data?.counts;
  const appointments = data?.appointments || [];
  const followUps = data?.followUps || [];
  // The first appointment still expected: it gets a highlight so the desk sees who is next
  const nowMs = data ? new Date(data.now).getTime() : 0;
  const nextId = appointments.find((a) => ["scheduled", "confirmed"].includes(a.status) && !a.arrivedAt && new Date(a.scheduledAt).getTime() > nowMs - 15 * 60 * 1000)?._id;

  return (
    <div>
      <PageHeader
        eyebrow={fmt.longDate().toUpperCase()}
        title="Today"
        description={`Who is booked, who has arrived, and what needs attention. Times are in ${fmt.timezone}.`}
        action={
          can(user.role, "appointments.write") && (
            <button onClick={() => setBooking("")} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors">
              Book appointment
            </button>
          )
        }
      />

      <div className="px-4 md:px-10 py-6 md:py-8 space-y-6">
        <ErrorNote onRetry={error ? reload : undefined}>{error || actionError}</ErrorNote>
        {loading && <Loading what="today" />}

        {data && (
          <>
            <div className="keep-cols grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
              <Tile label="STILL TO ARRIVE" value={counts.expected} hint={`${counts.total} booked today`} />
              <Tile label="WAITING NOW" value={counts.waiting} tone="text-teal-deep" hint="Arrived, not yet seen" />
              <Tile label="SEEN" value={counts.done} />
              <Tile label="NO-SHOW" value={counts.noShow} tone={counts.noShow ? "text-clay" : "text-ink"} hint={counts.cancelled ? `${counts.cancelled} cancelled` : undefined} />
            </div>

            {/* Desktop: the checklist sits above the schedule. Phones: folded to one line, below it. */}
            {data.setup && <SetupChecklist items={data.setup.items} className="hidden md:block" />}

            <section aria-labelledby="schedule-title">
              <h2 id="schedule-title" className="font-display text-[22px] text-ink mb-3">Schedule</h2>
              {appointments.length === 0 ? (
                <Empty
                  title="Nothing scheduled today"
                  action={
                    can(user.role, "appointments.write") && (
                      <button onClick={() => setBooking("")} className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">
                        Book an appointment
                      </button>
                    )
                  }
                >
                  New bookings for today appear here by themselves.
                </Empty>
              ) : (
                <div className="space-y-3">
                  {appointments.map((appt) => (
                    <div
                      key={appt._id}
                      className={`bg-card border rounded-xl px-4 md:px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 md:gap-4 ${
                        appt._id === nextId ? "border-teal" : "border-line"
                      }`}
                    >
                      <div className="flex items-start md:items-center gap-4 md:gap-5 min-w-0">
                        <div className="font-mono text-sm text-teal-deep w-[4.5rem] md:w-20 shrink-0 whitespace-nowrap">{fmt.time(appt.scheduledAt)}</div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">
                            {appt.patient?._id ? (
                              <Link href={`/patients/${appt.patient._id}`} className="hover:text-teal-deep">{appt.patient.name}</Link>
                            ) : (
                              "Unknown patient"
                            )}
                            <SourceTag source={appt.source} />
                            {appt._id === nextId && <span className="ml-2 text-[10px] font-mono uppercase tracking-wide text-teal-deep">next</span>}
                          </p>
                          <p className="text-[13px] text-muted">
                            {doctorLabel(appt.doctor?.name)} · {appt.reason || "General visit"}
                            {appt.arrivedAt && !["completed", "cancelled", "no-show"].includes(appt.status) && <span className="text-teal-deep"> · arrived {fmt.time(appt.arrivedAt)}</span>}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 flex-wrap md:justify-end">
                        <StatusPill status={appt.status} />
                        <StatusActions appointment={appt} onChanged={onChanged} onError={setActionError} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {data.setup && <SetupChecklist items={data.setup.items} folded className="md:hidden" />}

            <section aria-labelledby="followups-title">
              <h2 id="followups-title" className="font-display text-[22px] text-ink mb-1">Follow-ups due</h2>
              <p className="text-[13px] text-muted mb-3">Patients their doctor asked to come back, who have not booked yet.</p>
              {followUps.length === 0 ? (
                <p className="text-sm text-muted">No one is waiting for a follow-up appointment.</p>
              ) : (
                <ul className="bg-card border border-line rounded-xl divide-y divide-line overflow-hidden">
                  {followUps.map((f) => (
                    <li key={f.visitId} className={`px-4 md:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-l-4 ${f.daysOverdue > 0 ? "border-l-clay" : "border-l-transparent"}`}>
                      <div className="min-w-0">
                        <Link href={`/patients/${f.patient._id}`} className="text-sm font-medium text-ink hover:text-teal-deep">{f.patient.name}</Link>
                        <p className="text-[13px] text-muted">
                          <span className="font-mono">{f.patient.phone}</span> · due {fmt.date(f.followUpDate)}
                          {f.daysOverdue > 0 ? (
                            <span className="text-clay font-medium"> · {f.daysOverdue === 1 ? "1 day" : `${f.daysOverdue} days`} overdue</span>
                          ) : (
                            <span className="text-teal-deep font-medium"> · due today</span>
                          )}
                          {f.doctor ? ` · ${doctorLabel(f.doctor.name)}` : ""}
                        </p>
                      </div>
                      {can(user.role, "appointments.write") && (
                        <button onClick={() => setBooking(f.patient._id)} className="text-[12px] font-medium text-teal-deep border border-teal rounded-md px-3 py-1.5 hover:bg-sage-soft shrink-0 self-start sm:self-auto">
                          Book
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4">
              <LinkTile href="/waitlist" label="WAITING LIST" value={data.waitlist} hint={data.waitlist === 1 ? "patient waiting for a slot" : "patients waiting for a slot"} />
              {data.unpaidInvoices !== null && (
                <LinkTile href="/billing?status=outstanding" label="UNPAID INVOICES" value={data.unpaidInvoices} hint="unpaid or part paid" />
              )}
            </div>
          </>
        )}
      </div>

      {booking !== null && (
        <BookingDialog
          initialPatient={booking}
          onClose={() => setBooking(null)}
          onDone={() => {
            setBooking(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

// "/" is the front page for visitors and the Today screen for signed-in staff
export default function Home() {
  const { user, ready } = useAuth();
  if (!ready) return null;
  return user ? <TodayScreen /> : <Landing />;
}
