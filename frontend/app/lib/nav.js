import { can } from "./permissions";

// The main menu. Each item is shown to the roles that may use it (see lib/permissions.js; the server enforces
// the same rules). `key` is the letter used in the "g then letter" keyboard shortcut.
export const NAV = [
  { href: "/", label: "Today", key: "t", show: (r) => can(r, "appointments.read") },
  { href: "/calendar", label: "Calendar", key: "c", show: (r) => can(r, "appointments.read") },
  { href: "/patients", label: "Patients", key: "p" },
  { href: "/appointments", label: "Appointments", key: "a", show: (r) => can(r, "appointments.read") },
  { href: "/waitlist", label: "Waiting list", key: "w", show: (r) => can(r, "appointments.read") },
  { href: "/billing", label: "Billing", key: "b", show: (r) => can(r, "billing.use") },
  { href: "/doctors", label: "Doctors", key: "d", show: (r) => can(r, "appointments.read") },
  { href: "/analytics", label: "Analytics", key: "y", show: (r) => can(r, "analytics.view") },
  { href: "/messages", label: "Messages", key: "m", show: (r) => can(r, "messages.view") },
  { href: "/reports", label: "Revenue", key: "r", show: (r) => can(r, "billing.manage") },
  { href: "/notifications", label: "Alerts", key: "n", badge: true },
  { href: "/account", label: "Account", key: "u" },
  { href: "/settings", label: "Settings", key: "s", show: (r) => r === "admin" },
  { href: "/jobs", label: "Background jobs", key: "j", show: (r) => r === "admin" },
  { href: "/audit", label: "Audit log", key: "l", show: (r) => r === "admin" },
];

export const navFor = (role) => NAV.filter((item) => (item.show ? Boolean(role) && item.show(role) : true));

// Sign-in screens and the pages patients open from links never show the staff menu or shortcuts
const PUBLIC_PATHS = ["/login", "/register", "/forgot-password", "/reset-password", "/book", "/feedback", "/unsubscribe", "/pay"];
export const isPublicPath = (pathname) => PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
