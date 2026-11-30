"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "../../lib/api";
import { pt } from "../../lib/publicText";
import { useLoad } from "../../lib/useLoad";

function Shell({ children }) {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-paper px-5 py-10">
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}

// Page a patient opens from the feedback link in their message (no sign-in).
export default function FeedbackPage() {
  const { token } = useParams();
  const fetcher = useCallback(() => api.getFeedbackForm(token), [token]);
  const { data, error, loading } = useLoad(fetcher);

  if (loading) return <Shell><p className="text-sm text-muted text-center">Loading…</p></Shell>;
  if (error || !data) {
    return (
      <Shell>
        <div className="bg-card border border-line rounded-xl p-8 text-center">
          <p className="font-display text-[20px] text-ink">{pt("en").badLink}</p>
        </div>
      </Shell>
    );
  }
  return <FeedbackForm token={token} info={data} />;
}

function FeedbackForm({ token, info }) {
  const t = pt(info.language);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(info.alreadySubmitted ? "already" : "");

  async function submit(e) {
    e.preventDefault();
    if (!rating) return;
    setSaving(true);
    setError("");
    try {
      await api.submitFeedback(token, { rating, comment: comment || undefined });
      setDone("thanks");
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Shell>
      <div className="text-center mb-6">
        <p className="font-display text-[26px] text-ink">{info.clinic}</p>
        <div className="pulse-rule mx-auto mt-3" />
      </div>

      <div className="bg-card border border-line rounded-xl p-8">
        {done ? (
          <p className="font-display text-[20px] text-teal-deep text-center">{done === "already" ? t.alreadyDone : t.thanks}</p>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            <div className="text-center">
              <h1 className="font-display text-[22px] text-ink">{t.feedbackTitle}</h1>
              <p className="text-[13px] text-muted mt-1">{t.feedbackWith} {info.doctor} · {info.date}</p>
            </div>

            <div className="flex justify-center gap-1" role="radiogroup" aria-label={t.rate}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n}`}
                  onMouseEnter={() => setHover(n)}
                  onMouseLeave={() => setHover(0)}
                  onClick={() => setRating(n)}
                  className={`text-[40px] leading-none px-1 transition-colors ${n <= (hover || rating) ? "text-amber" : "text-line"}`}
                >
                  ★
                </button>
              ))}
            </div>
            <p className="text-[12px] text-muted text-center -mt-2">{t.rate}</p>

            <label className="block">
              <span className="block text-[12px] font-medium text-ink-soft mb-1.5">{t.comment}</span>
              <textarea
                rows={3}
                maxLength={1000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-white"
              />
            </label>

            {error && <p role="alert" className="text-[13px] text-clay bg-clay-soft rounded-md px-3 py-2">{error}</p>}

            <button
              type="submit"
              disabled={!rating || saving}
              className="w-full bg-teal text-white text-sm font-medium rounded-md py-2.5 hover:bg-teal-deep disabled:opacity-50"
            >
              {t.send}
            </button>
          </form>
        )}
      </div>
    </Shell>
  );
}
