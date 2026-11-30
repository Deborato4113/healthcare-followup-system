"use client";

import { useCallback, useEffect, useState } from "react";

// Loads data with `fetcher` (a promise-returning function that MUST be memoised with useCallback,
// because a new fetcher means "load again"). State is only set after the request resolves.
//
//   const fetcher = useCallback(() => api.getPatients(search), [search]);
//   const { data, error, loading, reload } = useLoad(fetcher, ready && !!user);
export function useLoad(fetcher, enabled = true) {
  const [state, setState] = useState({ source: null, data: null, error: "" });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    fetcher()
      .then((data) => {
        if (!cancelled) setState({ source: fetcher, data, error: "" });
      })
      .catch((err) => {
        if (!cancelled) {
          setState((s) => ({ source: fetcher, data: s.source === fetcher ? s.data : null, error: err.message }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, enabled, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  // "loading" only while the very first request for the current fetcher is in flight;
  // a reload keeps showing the previous data.
  return { data: state.source === fetcher ? state.data : null, error: state.error, loading: enabled && state.source !== fetcher, reload };
}
