"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../components/PageHeader";
import Pager from "../components/Pager";
import { api } from "../lib/api";
import { useRequireAuth } from "../lib/auth";
import { useFormat } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { NOTIFICATIONS_CHANGED } from "../lib/useUnread";
import { ErrorNote, Loading } from "../components/State";

const LIMIT = 20;
const TYPE_LABELS = {
  booking: "Booking",
  patient_reply: "Patient reply",
  opt_out: "Opt-out",
  payment: "Payment",
  message_failed: "Not delivered",
  feedback: "Feedback",
  system: "System",
};

export default function NotificationsPage() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [error, setError] = useState("");

  const fetcher = useCallback(() => api.getNotifications({ page, limit: LIMIT, unread: unreadOnly ? "1" : "" }), [page, unreadOnly]);
  const { data, error: loadError, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  async function markRead(id) {
    try {
      await api.markNotificationRead(id);
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  async function markAll() {
    setError("");
    try {
      await api.markAllNotificationsRead();
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!ready || !user) return null;
  const items = data?.items || [];

  return (
    <div>
      <PageHeader
        eyebrow="INBOX"
        title="Alerts"
        description="Things that happened while you were not looking: online bookings, patient replies, payments and messages that did not arrive."
        action={
          <button onClick={markAll} disabled={!data?.unread} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card disabled:opacity-40">
            Mark all as read
          </button>
        }
      />

      <div className="px-10 py-8">
        <label className="flex items-center gap-2 text-sm text-ink-soft mb-5">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => {
              setUnreadOnly(e.target.checked);
              setPage(1);
            }}
          />
          Show unread only {data ? `(${data.unread})` : ""}
        </label>

        {(loadError || error) && <ErrorNote className="mb-4">{loadError || error}</ErrorNote>}
        {loading && <Loading what="alerts" />}
        {!loading && !loadError && items.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">{unreadOnly ? "Nothing unread" : "No alerts yet"}</p>
            <p className="text-sm text-muted">New online bookings, replies and payments will show up here.</p>
          </div>
        )}

        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n._id} className={`border rounded-xl px-5 py-4 flex items-start justify-between gap-4 ${n.read ? "bg-card border-line" : "bg-sage-soft border-teal/30"}`}>
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-wide text-muted mb-1">
                  {TYPE_LABELS[n.type] || n.type} · {fmt.dateTime(n.createdAt)}
                </p>
                <p className={`text-sm ${n.read ? "text-ink-soft" : "text-ink font-medium"}`}>{n.title}</p>
                {n.body && <p className="text-[13px] text-muted mt-0.5">{n.body}</p>}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {n.link && (
                  <Link href={n.link} onClick={() => !n.read && markRead(n._id)} className="text-[13px] font-medium text-teal hover:text-teal-deep">
                    Open
                  </Link>
                )}
                {!n.read && (
                  <button onClick={() => markRead(n._id)} className="text-[13px] text-ink-soft hover:text-ink">
                    Mark read
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>

        {data && <Pager page={data.page} pages={data.pages} total={data.total} limit={data.limit} onPage={setPage} noun="alerts" />}
      </div>
    </div>
  );
}
