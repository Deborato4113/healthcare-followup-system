"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "../../lib/api";
import { pt } from "../../lib/publicText";
import { useLoad } from "../../lib/useLoad";

// Page opened from the "stop receiving these messages" link at the bottom of emails (no sign-in).
export default function UnsubscribePage() {
  const { token } = useParams();
  const fetcher = useCallback(() => api.getUnsubscribe(token), [token]);
  const { data, error, loading } = useLoad(fetcher);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const t = pt(data?.language);

  async function confirm() {
    setBusy(true);
    setActionError("");
    try {
      await api.postUnsubscribe(token);
      setDone(true);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-paper px-5 py-10">
      <div className="w-full max-w-md bg-card border border-line rounded-xl p-8 text-center">
        {loading && <p className="text-sm text-muted">Loading…</p>}
        {error && <p className="font-display text-[20px] text-ink">{pt("en").badLink}</p>}

        {data && (done || data.unsubscribed) && (
          <>
            <p className="font-display text-[20px] text-teal-deep mb-2">{done ? t.unsubDone : t.unsubAlready}</p>
            <p className="text-[13px] text-muted">{t.unsubNote}</p>
          </>
        )}

        {data && !done && !data.unsubscribed && (
          <>
            <h1 className="font-display text-[22px] text-ink mb-2">{t.unsubTitle}</h1>
            <p className="text-sm text-ink-soft mb-6">{t.unsubText} <strong>{data.clinic}</strong>.</p>
            {actionError && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2 mb-4">{actionError}</p>}
            <button
              onClick={confirm}
              disabled={busy}
              className="bg-ink text-white text-sm font-medium rounded-md px-5 py-2.5 hover:opacity-90 disabled:opacity-60"
            >
              {t.unsubButton}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
