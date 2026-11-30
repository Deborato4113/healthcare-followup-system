"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import RescheduleDialog from "./RescheduleDialog";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { toast } from "./Toaster";

const TONES = {
  teal: "text-teal-deep border-teal hover:bg-sage-soft",
  solid: "text-white bg-teal border-teal hover:bg-teal-deep",
  clay: "text-clay border-clay hover:bg-clay-soft",
  ink: "text-ink-soft border-line hover:bg-paper",
};

const BTN = "text-[12px] font-medium border rounded-md px-3 py-1.5 md:px-2.5 md:py-1 transition-colors disabled:opacity-50";

// "More" drop-down for the actions that are used less often. Closes on outside click and Escape.
function MoreMenu({ children }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className={`${BTN} ${TONES.ink}`}>
        More ▾
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 bg-card border border-line rounded-lg shadow-lg py-1">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const itemClass = (danger) =>
  `block w-full text-left text-[13px] px-3 py-2 hover:bg-paper disabled:opacity-50 ${danger ? "text-clay" : "text-ink"}`;

// Everything staff can do to one appointment. The common ones are one tap: Arrived, Done, No-show, Remind.
// The rest (confirm, reschedule, visit notes, cancel) are under "More".
// `onChanged` is called after any successful change so the page can reload; `onError` receives messages.
export default function StatusActions({ appointment, onChanged, onError }) {
  const router = useRouter();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [openedAt] = useState(() => Date.now()); // when this row was drawn; used to hide Remind for long-past times

  const status = appointment.status;
  const isActive = ["scheduled", "confirmed"].includes(status);
  const arrived = Boolean(appointment.arrivedAt);
  const canOpenVisit = ["admin", "doctor"].includes(user?.role) && status !== "cancelled";
  const patientId = appointment.patient?._id || appointment.patient;
  // A reminder is pointless once the time has long gone
  const remindable = isActive && new Date(appointment.scheduledAt).getTime() > openedAt - 60 * 60 * 1000;

  async function run(fn) {
    setBusy(true);
    onError?.("");
    try {
      await fn();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  }

  const name = appointment.patient?.name || "Appointment";

  // The server lets Done / No-show / Attended be taken back for two minutes; the toast offers it for eight seconds
  const undo = async () => {
    try {
      await api.undoStatus(appointment._id);
      toast(`${name}: change undone`);
    } catch (err) {
      toast(err.message, { tone: "error" });
    }
    onChanged?.();
  };

  const changeStatus = (to) =>
    run(async () => {
      await api.updateAppointmentStatus(appointment._id, to);
      if (to === "completed" || to === "no-show") {
        toast(`${name} marked as ${to === "completed" ? "done" : "no-show"}`, { action: { label: "Undo", onClick: undo }, ms: 8000 });
      }
      onChanged?.();
    });

  const toggleArrival = () =>
    run(async () => {
      await api.setArrival(appointment._id, !arrived);
      onChanged?.();
    });

  const remind = () =>
    run(async () => {
      const r = await api.sendReminder(appointment._id);
      toast(r.channel ? `Reminder sent to ${name} by ${r.channel}` : `Reminder sent to ${name}`);
      onChanged?.();
    });

  const openVisit = () =>
    run(async () => {
      const visit = await api.startVisit(appointment._id);
      router.push(`/visits/${visit._id}`);
    });

  const hasMore = isActive || canOpenVisit;
  if (!isActive && status !== "no-show" && status !== "completed" && !hasMore) return null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {isActive && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={toggleArrival}
              aria-pressed={arrived}
              title={arrived ? "Arrived. Tap to undo." : "The patient has arrived"}
              className={`${BTN} ${arrived ? TONES.solid : TONES.teal}`}
            >
              {arrived ? "✓ Arrived" : "Arrived"}
            </button>
            <button type="button" disabled={busy} onClick={() => changeStatus("completed")} className={`${BTN} ${TONES.teal}`}>
              Done
            </button>
            <button type="button" disabled={busy} onClick={() => changeStatus("no-show")} className={`${BTN} ${TONES.clay}`}>
              No-show
            </button>
            {remindable && (
              <button type="button" disabled={busy} onClick={remind} className={`${BTN} ${TONES.ink}`}>
                Remind
              </button>
            )}
          </>
        )}
        {status === "no-show" && (
          <button type="button" disabled={busy} onClick={() => changeStatus("completed")} className={`${BTN} ${TONES.teal}`}>
            Attended
          </button>
        )}
        {status === "completed" && (
          <Link href={`/billing/new?appointment=${appointment._id}&patient=${patientId}`} className={`${BTN} ${TONES.teal}`}>
            Bill
          </Link>
        )}

        {hasMore && (
          <MoreMenu>
            {(close) => (
              <>
                {status === "scheduled" && (
                  <button type="button" role="menuitem" disabled={busy} className={itemClass()} onClick={() => (close(), changeStatus("confirmed"))}>
                    Confirm
                  </button>
                )}
                {isActive && (
                  <button type="button" role="menuitem" disabled={busy} className={itemClass()} onClick={() => (close(), setRescheduling(true))}>
                    Reschedule
                  </button>
                )}
                {canOpenVisit && (
                  <button type="button" role="menuitem" disabled={busy} className={itemClass()} onClick={() => (close(), openVisit())}>
                    Visit notes
                  </button>
                )}
                {isActive && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    className={itemClass(true)}
                    onClick={() => {
                      close();
                      if (window.confirm("Cancel this appointment?")) changeStatus("cancelled");
                    }}
                  >
                    Cancel appointment
                  </button>
                )}
              </>
            )}
          </MoreMenu>
        )}
      </div>

      {rescheduling && (
        <RescheduleDialog
          appointment={appointment}
          onClose={() => setRescheduling(false)}
          onDone={() => {
            setRescheduling(false);
            onChanged?.();
          }}
        />
      )}
    </>
  );
}
