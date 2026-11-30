"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

export const NOTIFICATIONS_CHANGED = "followup:notifications-changed";

// Number of unread alerts. Asks the server once a minute (only while the tab is visible) and straight away
// when the alerts page changes something.
export function useUnread(enabled) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    const refresh = () => {
      if (document.hidden) return;
      api
        .unreadCount()
        .then((r) => {
          if (!cancelled) setCount(r.unread || 0);
        })
        .catch(() => {});
    };

    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
    };
  }, [enabled]);

  return count;
}
