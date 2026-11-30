"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import StatusPill from "../components/StatusPill";
import StatusActions from "../components/StatusActions";
import SourceTag from "../components/SourceTag";
import BookingDialog from "../components/BookingDialog";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { doctorLabel, useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import Pager from "../components/Pager";
import { Empty, ErrorNote, Loading } from "../components/State";

const PAGE_SIZE = 20;

const FILTERS = ["", "scheduled", "confirmed", "completed", "no-show", "cancelled"];

export default function AppointmentsPage() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const [statusFilter, setStatusFilter] = useState("");
  const [booking, setBooking] = useState(false);
  const [actionError, setActionError] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");

  const fetcher = useCallback(() => api.getAppointments({ status: statusFilter, q, page, limit: PAGE_SIZE, order: "desc" }), [statusFilter, q, page]);
  const { data, error, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  if (!ready || !user) return null;
  const appointments = data?.items || [];

  return (
    <div>
      <PageHeader
        eyebrow="BOOKING"
        title="Appointments"
        description={`Book a visit and track status across the clinic. Times are in ${fmt.timezone}.`}
        action={
          <button
            onClick={() => setBooking(true)}
            className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep transition-colors"
          >
            Book appointment
          </button>
        }
      />

      <div className="px-4 md:px-10 py-6 md:py-8">
        <ErrorNote className="mb-4" onRetry={error ? reload : undefined}>{error || actionError}</ErrorNote>

        <div className="flex flex-wrap gap-2 mb-6" role="group" aria-label="Filter by status">
          {FILTERS.map((s) => (
            <button
              key={s}
              onClick={() => {
                setStatusFilter(s);
                setPage(1);
              }}
              aria-pressed={statusFilter === s}
              className={`text-[12px] font-medium rounded-full px-3 py-1.5 border transition-colors capitalize ${
                statusFilter === s ? "bg-ink text-white border-ink" : "text-ink-soft border-line hover:bg-card"
              }`}
            >
              {s || "All"}
            </button>
          ))}
        </div>

        <form
          role="search"
          className="flex gap-2 mb-6"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(search.trim());
            setPage(1);
          }}
        >
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search appointments by patient"
            placeholder="Search by patient name or phone"
            maxLength={100}
            className="flex-1 border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-card"
          />
          <button type="submit" className="text-sm font-medium text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Search</button>
        </form>

        {loading && <Loading what="appointments" />}

        {!loading && !error && appointments.length === 0 && (
          <Empty
            title={statusFilter || q ? "No appointments match" : "No appointments yet"}
            action={
              statusFilter || q ? (
                <button
                  onClick={() => {
                    setStatusFilter("");
                    setSearch("");
                    setQ("");
                    setPage(1);
                  }}
                  className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft"
                >
                  Clear filters
                </button>
              ) : (
                <button onClick={() => setBooking(true)} className="text-sm font-medium text-teal-deep border border-teal rounded-md px-4 py-2 hover:bg-sage-soft">
                  Book the first appointment
                </button>
              )
            }
          >
            {statusFilter || q ? "Try another status or search." : "Appointments you book, and ones patients book online, are listed here."}
          </Empty>
        )}

        <div className="space-y-3">
          {appointments.map((appt) => (
            <div key={appt._id} className="bg-card border border-line rounded-xl px-4 md:px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 md:gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">
                  {appt.patient?._id ? (
                    <Link href={`/patients/${appt.patient._id}`} className="hover:text-teal-deep">{appt.patient.name}</Link>
                  ) : (
                    "Unknown patient"
                  )}
                  <SourceTag source={appt.source} />
                </p>
                <p className="text-[13px] text-muted">
                  {fmt.dateTime(appt.scheduledAt)} · {doctorLabel(appt.doctor?.name)}
                  {appt.reason ? ` · ${appt.reason}` : ""}
                  {appt.arrivedAt && ["scheduled", "confirmed"].includes(appt.status) && <span className="text-teal-deep"> · arrived {fmt.time(appt.arrivedAt)}</span>}
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap md:justify-end">
                <StatusPill status={appt.status} />
                <StatusActions appointment={appt} onChanged={reload} onError={setActionError} />
              </div>
            </div>
          ))}
        </div>

        {data && <Pager page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} noun="appointments" />}
      </div>

      {booking && (
        <BookingDialog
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
