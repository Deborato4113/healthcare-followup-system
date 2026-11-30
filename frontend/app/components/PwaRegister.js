"use client";

import { useEffect } from "react";

// Registers the service worker that makes the app installable. Production only: during development a
// service worker would keep serving old files.
export default function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
