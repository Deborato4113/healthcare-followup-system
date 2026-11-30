"use client";

import { useCallback, useMemo, useState } from "react";
import PageHeader from "../components/PageHeader";
import StatusPill from "../components/StatusPill";
import StatusActions from "../components/StatusActions";
import BookingDialog from "../components/BookingDialog";
import Modal from "../components/Modal";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { WEEKDAYS, addDays, doctorLabel, hhmmToMinutes, isoWeekday, useFormat, weekStart } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { isBookable } from "../lib/permissions";

const PX_PER_HOUR = 56;
const DEFAULT_START = 8 * 60;
const DEFAULT_END = 19 * 60;

const BLOCK_TONES = {
  scheduled: "bg-sage-soft border-teal text-teal-deep",
  confirmed: "bg-teal border-teal-deep text-white",
  completed: "bg-ink border-ink text-white",
  "no-show": "bg-clay-soft border-clay text-clay",
};

export default function CalendarPage() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const enabled = ready && Boolean(user);

  const [doctorId, setDoctorId] = useState("");
  const [weekOf, setWeekOf] = useState(null); // Monday of the shown week; null = this week
  const [booking, setBooking] = useState(null); // { date }
  const [selected, setSelected] = useState(null);
  const [actionError, setActionError] = useState("");

  const doctorsFetcher = useCallback(() => api.getDoctors(), []);
  const doctorsLoad = useLoad(doctorsFetcher, enabled);
  const doctors = useMemo(() => (doctorsLoad.data || []).filter((d) => isBookable(d)), [doctorsLoad.data]);

  // Until the person picks one: themselves if they are a bookable doctor, otherwise the first doctor
  const activeDoctorId =
    doctorId || (doctors.find((d) => d._id === user?._id) || doctors[0])?._id || "";
  const doctor = doctors.find((d) => d._id === activeDoctorId);

  const monday = weekOf || weekStart(fmt.todayYmd());
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const today = fmt.todayYmd();

  const apptFetcher = useCallback(
    () => api.getAppointments({ doctor: activeDoctorId, from: monday, to: addDays(monday, 6), limit: 1000 }),
    [activeDoctorId, monday]
  );
  const appts = useLoad(apptFetcher, enabled && Boolean(activeDoctorId));

  const hours = useMemo(() => {
    if (!doctor || !user) return [];
    return doctor.weeklyHours?.length ? doctor.weeklyHours : user.clinic.settings.workingHours;
  }, [doctor, user]);

  // Visible hour range: the working hours of the week, widened to include any booking outside them
  const { startMin, endMin } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const h of hours) {
      lo = Math.min(lo, hhmmToMinutes(h.start));
      hi = Math.max(hi, hhmmToMinutes(h.end));
    }
    for (const a of appts.data || []) {
      const p = fmt.parts(a.scheduledAt);
      lo = Math.min(lo, p.minutes);
      hi = Math.max(hi, p.minutes + (a.durationMinutes || 30));
    }
    if (!Number.isFinite(lo)) {
      lo = DEFAULT_START;
      hi = DEFAULT_END;
    }
    return { startMin: Math.floor(lo / 60) * 60, endMin: Math.ceil(hi / 60) * 60 };
  }, [hours, appts.data, fmt]);

  if (!ready || !user) return null;

  const gridHeight = ((endMin - startMin) / 60) * PX_PER_HOUR;
  const hourMarks = [];
  for (let m = startMin; m < endMin; m += 60) hourMarks.push(m);
  const px = (minutes) => ((minutes - startMin) / 60) * PX_PER_HOUR;

  const visible = (appts.data || []).filter((a) => a.status !== "cancelled");
  const rangeLabel = `${fmt.date(`${monday}T12:00:00Z`)} – ${fmt.date(`${addDays(monday, 6)}T12:00:00Z`)}`;

  return (
    <div>
      <PageHeader
        eyebrow="WEEK VIEW"
        title="Calendar"
        description={`Shaded hours are working hours. Click a day to book, or an appointment to manage it. Times in ${fmt.timezone}.`}
        action={
          <button
            onClick={() => setBooking({ date: today })}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
          >
            Book appointment
          </button>
        }
      />

      <div className="px-10 py-8">
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <select
            aria-label="Doctor"
            value={activeDoctorId}
            onChange={(e) => setDoctorId(e.target.value)}
            className="border border-line rounded-md px-3 py-2 text-sm bg-white"
          >
            {doctors.map((d) => (
              <option key={d._id} value={d._id}>{doctorLabel(d.name)}</option>
            ))}
          </select>
          <button onClick={() => setWeekOf(addDays(monday, -7))} className="border border-line rounded-md px-3 py-2 text-sm text-ink-soft hover:bg-card" aria-label="Previous week">←</button>
          <button onClick={() => setWeekOf(null)} className="border border-line rounded-md px-3 py-2 text-sm text-ink-soft hover:bg-card">This week</button>
          <button onClick={() => setWeekOf(addDays(monday, 7))} className="border border-line rounded-md px-3 py-2 text-sm text-ink-soft hover:bg-card" aria-label="Next week">→</button>
          <span className="font-mono text-[12px] text-muted">{rangeLabel}</span>
        </div>

        {(doctorsLoad.error || appts.error || actionError) && (
          <p role="alert" className="text-sm text-clay bg-clay-soft inline-block px-3 py-2 rounded-md mb-4">
            {doctorsLoad.error || appts.error || actionError}
          </p>
        )}

        {!doctorsLoad.loading && doctors.length === 0 && (
          <p className="text-sm text-muted">Add a doctor first (Doctors page) to see a calendar.</p>
        )}

        {doctor && (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            <div className="grid" style={{ gridTemplateColumns: "56px repeat(7, minmax(0, 1fr))" }}>
              <div className="border-b border-line" />
              {days.map((ymd, i) => (
                <button
                  key={ymd}
                  onClick={() => setBooking({ date: ymd < today ? today : ymd })}
                  className={`border-b border-l border-line py-2 text-center hover:bg-paper ${ymd === today ? "bg-sage-soft" : ""}`}
                  title="Book on this day"
                >
                  <span className="block text-[11px] font-mono text-muted">{WEEKDAYS[i].short.toUpperCase()}</span>
                  <span className={`block text-sm ${ymd === today ? "text-teal-deep font-medium" : "text-ink"}`}>{ymd.slice(8)}</span>
                </button>
              ))}

              <div className="relative" style={{ height: gridHeight }}>
                {hourMarks.map((m) => (
                  <span
                    key={m}
                    className="absolute right-2 -translate-y-1/2 font-mono text-[10px] text-muted"
                    style={{ top: px(m) }}
                  >
                    {String(m / 60).padStart(2, "0")}:00
                  </span>
                ))}
              </div>

              {days.map((ymd) => {
                const weekday = isoWeekday(ymd);
                const open = hours.filter((h) => h.day === weekday);
                const dayAppts = visible.filter((a) => fmt.parts(a.scheduledAt).ymd === ymd);
                const offToday = (doctor.timeOff || []).some((t) => {
                  const f = fmt.parts(t.from).ymd;
                  const e = fmt.parts(new Date(new Date(t.to).getTime() - 1)).ymd;
                  return f <= ymd && ymd <= e;
                });

                return (
                  <div key={ymd} className="relative border-l border-line" style={{ height: gridHeight }}>
                    {hourMarks.map((m) => (
                      <div key={m} className="absolute inset-x-0 border-t border-line/70" style={{ top: px(m) }} />
                    ))}
                    {open.map((h, i) => (
                      <div
                        key={i}
                        className={`absolute inset-x-0 ${offToday ? "bg-clay-soft/60" : "bg-sage-soft/60"}`}
                        style={{ top: px(hhmmToMinutes(h.start)), height: px(hhmmToMinutes(h.end)) - px(hhmmToMinutes(h.start)) }}
                      />
                    ))}
                    {offToday && (
                      <span className="absolute top-1 left-1 text-[10px] font-mono text-clay">TIME OFF</span>
                    )}
                    {dayAppts.map((a) => {
                      const p = fmt.parts(a.scheduledAt);
                      const dur = a.durationMinutes || 30;
                      return (
                        <button
                          key={a._id}
                          onClick={() => setSelected(a)}
                          className={`absolute left-0.5 right-0.5 rounded border-l-4 px-1.5 py-0.5 text-left overflow-hidden text-[11px] leading-tight ${BLOCK_TONES[a.status] || BLOCK_TONES.scheduled}`}
                          style={{ top: px(p.minutes), height: Math.max((dur / 60) * PX_PER_HOUR - 2, 18) }}
                          title={`${a.patient?.name} · ${fmt.time(a.scheduledAt)}`}
                        >
                          <span className="font-medium block truncate">{a.patient?.name || "Patient"}</span>
                          <span className="block truncate opacity-80">{fmt.time(a.scheduledAt)}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {booking && (
        <BookingDialog
          initialDoctor={activeDoctorId}
          initialDate={booking.date}
          onClose={() => setBooking(null)}
          onDone={() => {
            setBooking(null);
            appts.reload();
          }}
        />
      )}

      {selected && (
        <Modal title="Appointment" onClose={() => setSelected(null)}>
          <p className="text-sm font-medium text-ink">{selected.patient?.name}</p>
          <p className="text-[13px] text-muted mb-3">
            {fmt.dateTime(selected.scheduledAt)} · {doctorLabel(selected.doctor?.name)}
            {selected.reason ? ` · ${selected.reason}` : ""}
          </p>
          <div className="mb-4"><StatusPill status={selected.status} /></div>
          <StatusActions
            appointment={selected}
            onError={setActionError}
            onChanged={() => {
              setSelected(null);
              appts.reload();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
