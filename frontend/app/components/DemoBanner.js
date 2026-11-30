"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { clearSession } from "../lib/session";
import { toast } from "./Toaster";

// A slim bar across the top whenever the signed-in clinic is the demo: says so, and lets the visitor start over or leave.
export default function DemoBanner() {
  const { user } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!user?.clinic?.isDemo) return null;

  const reset = async () => {
    if (!window.confirm("Put all the sample data back as it was? Your changes will be lost.")) return;
    setBusy(true);
    try {
      await api.resetDemo();
      toast("Demo data reset");
      // A full page load (not a client-side move), so every screen starts from the fresh data
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/";
    } catch (err) {
      toast(err.message, { tone: "error" });
      setBusy(false);
    }
  };

  const exit = () => {
    clearSession();
    router.push("/");
  };

  return (
    <div className="demo-banner sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-1 px-4 md:px-10 py-2 text-[12.5px] print:hidden">
      <p className="flex-1 min-w-[12rem]">
        <strong className="font-semibold">Demo clinic.</strong> Everything here is sample data, and no real message is ever sent.
      </p>
      <div className="flex items-center gap-4 shrink-0">
        {user.role === "admin" && (
          <button type="button" onClick={reset} disabled={busy} className="underline underline-offset-2 disabled:opacity-60 min-h-0">
            {busy ? "Resetting…" : "Reset sample data"}
          </button>
        )}
        <button type="button" onClick={exit} className="font-semibold underline underline-offset-2 min-h-0">
          Exit demo
        </button>
      </div>
    </div>
  );
}
