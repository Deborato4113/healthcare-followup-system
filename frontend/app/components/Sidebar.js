"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "../lib/auth";
import { ROLE_LABELS } from "../lib/permissions";
import { isPublicPath, navFor } from "../lib/nav";
import { useTheme } from "../lib/theme";
import { useUnread } from "../lib/useUnread";
import ThemeButton from "./ThemeButton";

const THEME_LABEL = { system: "Match device", light: "Light", dark: "Dark" };

export const openSearch = () => window.dispatchEvent(new Event("open-search"));

export default function Sidebar() {
  const pathname = usePathname();
  const { user, ready, logout } = useAuth();
  const { theme, next } = useTheme();
  // The menu is "open" only for the page it was opened on, so moving to another page closes it by itself
  const [openOn, setOpenOn] = useState(null);

  const isPublic = isPublicPath(pathname);
  const unread = useUnread(ready && Boolean(user) && !isPublic);

  // Public pages, and the front page for visitors, have no staff menu
  if (isPublic || (pathname === "/" && !(ready && user))) return null;

  const open = openOn === pathname;
  const items = navFor(user?.role);

  return (
    <>
      {/* Phone / narrow screens: a top bar with a menu button */}
      <div className="md:hidden flex items-center justify-between gap-3 border-b border-line bg-card px-4 py-3 print:hidden">
        <button
          type="button"
          onClick={() => setOpenOn(open ? null : pathname)}
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          className="relative text-ink border border-line rounded-md px-3 py-1.5 text-sm"
        >
          {open ? "Close" : "Menu"}
          {unread > 0 && !open && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-clay" aria-hidden="true" />}
        </button>
        <p className="font-display text-[18px] text-ink truncate flex-1">{user?.clinic?.name || "Follow-up"}</p>
        <ThemeButton />
        {user && (
          <button type="button" onClick={openSearch} aria-label="Search patients and pages" className="text-ink border border-line rounded-md px-3 py-1.5 text-sm">
            Search
          </button>
        )}
      </div>

      <aside
        id="main-nav"
        className={`${open ? "flex" : "hidden"} md:flex w-full md:w-64 shrink-0 border-r border-line bg-card flex-col print:hidden`}
      >
        <div className="px-6 pt-8 pb-4 hidden md:block">
          <div className="flex items-start justify-between gap-2">
            <p className="font-display text-[22px] leading-none text-ink truncate">{user?.clinic?.name || "Follow-up"}</p>
            <ThemeButton className="-mt-2 -mr-2 shrink-0" />
          </div>
          <div className="pulse-rule mt-3 mb-1" />
          <p className="font-mono text-[11px] text-muted mt-2 tracking-wide">CLINIC DASHBOARD</p>
        </div>

        {user && (
          <div className="px-3 pb-2 hidden md:block">
            <button
              type="button"
              onClick={openSearch}
              className="w-full flex items-center justify-between gap-2 text-[13px] text-muted border border-line rounded-md px-3 py-2 hover:bg-paper"
              aria-label="Search patients and pages (Ctrl+K)"
            >
              <span>Search…</span>
              <kbd className="font-mono text-[10px] border border-line rounded px-1.5 py-0.5">Ctrl K</kbd>
            </button>
          </div>
        )}

        <nav className="flex-1 px-3 py-3 md:py-0" aria-label="Main">
          {items.map((item, i) => {
            const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpenOn(null)}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-md text-sm mb-1 transition-colors ${
                  active ? "bg-sage-soft text-teal-deep font-medium" : "text-ink-soft hover:bg-paper"
                }`}
              >
                <span className="font-mono text-[10px] text-muted w-4">{String(i + 1).padStart(2, "0")}</span>
                <span className="flex-1">{item.label}</span>
                {item.badge && unread > 0 && (
                  <span
                    className="font-mono text-[10px] bg-clay text-white rounded-full min-w-5 h-5 px-1.5 flex items-center justify-center"
                    aria-label={`${unread} unread`}
                  >
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="px-6 py-5 border-t border-line md:min-h-[88px]">
          {ready && user && (
            <div>
              <p className="text-sm font-medium text-ink">{user.name}</p>
              <p className="text-[12px] text-muted mb-3">{ROLE_LABELS[user.role] || user.role}</p>
              <div className="flex items-center justify-between gap-3">
                <button onClick={logout} className="text-[13px] text-clay hover:text-ink-soft transition-colors">
                  Sign out
                </button>
                <button
                  type="button"
                  onClick={next}
                  title="Change the colour theme"
                  aria-label={`Colour theme: ${THEME_LABEL[theme]}. Click to change.`}
                  className="text-[12px] text-muted hover:text-ink border border-line rounded-full px-2.5 py-1"
                >
                  {THEME_LABEL[theme]}
                </button>
              </div>
            </div>
          )}
          {ready && !user && (
            <Link href="/login" className="text-[13px] text-teal hover:text-teal-deep">
              Sign in
            </Link>
          )}
        </div>
      </aside>
    </>
  );
}
