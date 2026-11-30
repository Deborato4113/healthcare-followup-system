"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Short messages at the bottom of the screen ("Marked as done · Undo"). Call toast() from anywhere;
// the <Toaster /> in the layout shows them. Each one disappears by itself after `ms`.
//   toast("Reminder sent")
//   toast("Marked as no-show", { action: { label: "Undo", onClick: () => … }, ms: 8000 })
//   toast("Could not undo", { tone: "error" })
export function toast(text, options = {}) {
  window.dispatchEvent(new CustomEvent("app-toast", { detail: { text, ...options } }));
}

let seq = 0;

export default function Toaster() {
  const [items, setItems] = useState([]);
  const timers = useRef(new Map());

  const remove = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((list) => list.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const all = timers.current;
    const onToast = (e) => {
      const id = ++seq;
      const item = { id, tone: "info", ms: 4000, ...e.detail };
      setItems((list) => [...list.slice(-2), item]); // at most three on screen
      all.set(id, setTimeout(() => remove(id), item.ms));
    };
    window.addEventListener("app-toast", onToast);
    return () => {
      window.removeEventListener("app-toast", onToast);
      all.forEach((t) => clearTimeout(t));
      all.clear();
    };
  }, [remove]);

  return (
    <div aria-live="polite" className="fixed z-50 inset-x-0 bottom-4 px-4 flex flex-col items-center gap-2 pointer-events-none md:items-end md:right-6 md:left-auto print:hidden">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className={`toast pointer-events-auto w-full max-w-sm flex items-center gap-3 rounded-lg shadow-lg px-4 py-3 text-sm ${
            t.tone === "error" ? "toast-error" : "toast-info"
          }`}
        >
          <span className="flex-1 min-w-0">{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                remove(t.id);
                t.action.onClick();
              }}
              className="font-semibold underline underline-offset-2 shrink-0 min-h-0"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => remove(t.id)} className="opacity-70 hover:opacity-100 shrink-0 min-h-0">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
