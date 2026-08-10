"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "../lib/auth";

const NAV = [
  { href: "/", label: "Today", eyebrow: "01" },
  { href: "/patients", label: "Patients", eyebrow: "02" },
  { href: "/appointments", label: "Appointments", eyebrow: "03" },
  { href: "/doctors", label: "Doctors", eyebrow: "04" },
  { href: "/analytics", label: "Analytics", eyebrow: "05" },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { user, ready, logout } = useAuth();

  if (pathname === "/login" || pathname === "/register") return null;

  return (
    <aside className="w-64 shrink-0 border-r border-line bg-card flex flex-col">
      <div className="px-6 pt-8 pb-6">
        <p className="font-display text-[22px] leading-none text-ink">Follow-up</p>
        <div className="pulse-rule mt-3 mb-1" />
        <p className="font-mono text-[11px] text-muted mt-2 tracking-wide">CLINIC DASHBOARD</p>
      </div>

      <nav className="flex-1 px-3">
        {NAV.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-md text-sm mb-1 transition-colors ${
                active
                  ? "bg-sage-soft text-teal-deep font-medium"
                  : "text-ink-soft hover:bg-paper"
              }`}
            >
              <span className="font-mono text-[10px] text-muted w-4">{item.eyebrow}</span>
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="px-6 py-5 border-t border-line">
        {ready && user ? (
          <div>
            <p className="text-sm font-medium text-ink">{user.name}</p>
            <p className="text-[12px] text-muted mb-3">{user.role}</p>
            <button
              onClick={logout}
              className="text-[13px] text-clay hover:text-ink-soft transition-colors"
            >
              Sign out
            </button>
          </div>
        ) : (
          <Link href="/login" className="text-[13px] text-teal hover:text-teal-deep">
            Sign in
          </Link>
        )}
      </div>
    </aside>
  );
}
