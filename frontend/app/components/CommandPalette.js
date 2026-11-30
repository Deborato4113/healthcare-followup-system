"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { isPublicPath, navFor } from "../lib/nav";

const SHORTCUTS = [
  ["Ctrl K  or  /", "Search patients and pages"],
  ["?", "Show this list"],
  ["g then t", "Today"],
  ["g then p", "Patients"],
  ["g then a", "Appointments"],
  ["g then c", "Calendar"],
  ["g then b", "Billing"],
  ["g then n", "Alerts"],
  ["Esc", "Close"],
];

// Typing in a field must never trigger a one-letter shortcut
const isTyping = (el) => Boolean(el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable));

// Search box for the whole app (Ctrl/Cmd+K, "/" or the Search button), plus "g then letter" jumps between pages.
export default function CommandPalette() {
  const { user, ready } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [found, setFound] = useState({ term: "", items: [], error: "" });
  const inputRef = useRef(null);
  const gAt = useRef(0);

  const enabled = ready && Boolean(user) && !isPublicPath(pathname);
  const pages = useMemo(() => navFor(user?.role), [user?.role]);
  const term = q.trim();

  function show(withHelp = false) {
    setQ("");
    setActive(0);
    setHelp(withHelp);
    setOpen(true);
  }
  const close = () => setOpen(false);

  // Keyboard shortcuts
  useEffect(() => {
    if (!enabled) return undefined;
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) setOpen(false);
        else show();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || document.querySelector("[role='dialog']")) return;
      if (e.key === "/") {
        e.preventDefault();
        show();
      } else if (e.key === "?") {
        e.preventDefault();
        show(true);
      } else if (e.key === "g") {
        gAt.current = Date.now();
      } else if (Date.now() - gAt.current < 1200) {
        gAt.current = 0;
        const target = pages.find((p) => p.key === e.key.toLowerCase());
        if (target) {
          e.preventDefault();
          router.push(target.href);
        }
      }
    }
    const onOpen = () => show();
    window.addEventListener("keydown", onKey);
    window.addEventListener("open-search", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("open-search", onOpen);
    };
  }, [enabled, open, pages, router]);

  // Patient search, shortly after the typing stops
  useEffect(() => {
    if (!open || term.length < 2) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .getPatientsPage({ search: term, page: 1, limit: 6, sort: "name" })
        .then((data) => !cancelled && setFound({ term, items: data.items || [], error: "" }))
        .catch((err) => !cancelled && setFound({ term, items: [], error: err.message }));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, term]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const searching = term.length >= 2 && found.term !== term;
  const patientItems = term.length >= 2 && found.term === term ? found.items : [];
  const pageItems = pages.filter((p) => !term || p.label.toLowerCase().includes(term.toLowerCase()));
  const rows = [
    ...patientItems.map((p) => ({ id: `p-${p._id}`, label: p.name, hint: p.phone, href: `/patients/${p._id}`, group: "Patients" })),
    ...pageItems.map((p) => ({ id: `g-${p.href}`, label: p.label, hint: p.key ? `g ${p.key}` : "", href: p.href, group: "Go to" })),
  ];
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  function go(row) {
    if (!row) return;
    setOpen(false);
    router.push(row.href);
  }

  function onInputKey(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(Math.min(current + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(Math.max(current - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(rows[current]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  if (!enabled || !open) return null;
  const showHelp = help && !term;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/40 px-4 pt-[12vh] print:hidden" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="w-full max-w-lg bg-card border border-line rounded-xl shadow-xl overflow-hidden">
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onInputKey}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={rows[current] ? `opt-${rows[current].id}` : undefined}
          aria-label="Search patients by name or phone, or type a page name"
          placeholder="Search a patient, or jump to a page…"
          maxLength={100}
          className="w-full px-4 py-3.5 text-sm bg-transparent text-ink outline-none border-b border-line"
        />

        {showHelp ? (
          <div className="px-4 py-3 max-h-[50vh] overflow-y-auto">
            <p className="font-mono text-[11px] text-muted mb-2">KEYBOARD SHORTCUTS</p>
            <dl className="text-sm">
              {SHORTCUTS.map(([keys, what]) => (
                <div key={keys} className="flex justify-between gap-4 py-1.5 border-b border-line last:border-0">
                  <dt className="font-mono text-[12px] text-ink-soft">{keys}</dt>
                  <dd className="text-ink">{what}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <ul id="palette-list" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto py-1">
            {searching && <li className="px-4 py-2 text-[13px] text-muted">Searching patients…</li>}
            {found.error && term.length >= 2 && found.term === term && <li className="px-4 py-2 text-[13px] text-clay">{found.error}</li>}
            {rows.map((row, i) => (
              <li key={row.id} role="presentation">
                {(i === 0 || rows[i - 1].group !== row.group) && <p className="font-mono text-[10px] text-muted px-4 pt-2 pb-1">{row.group.toUpperCase()}</p>}
                <button
                  type="button"
                  role="option"
                  id={`opt-${row.id}`}
                  aria-selected={i === current}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(row)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-2 text-sm text-left ${i === current ? "bg-sage-soft text-teal-deep" : "text-ink"}`}
                >
                  <span className="truncate">{row.label}</span>
                  <span className="font-mono text-[11px] text-muted shrink-0">{row.hint}</span>
                </button>
              </li>
            ))}
            {rows.length === 0 && !searching && <li className="px-4 py-3 text-[13px] text-muted">Nothing matches “{term}”.</li>}
          </ul>
        )}

        <p className="px-4 py-2 border-t border-line text-[11px] text-muted flex justify-between">
          <span>↑ ↓ to move · Enter to open · Esc to close</span>
          <button type="button" onClick={() => setHelp(!help)} className="underline">
            {help ? "Hide shortcuts" : "Shortcuts"}
          </button>
        </p>
      </div>
    </div>
  );
}
