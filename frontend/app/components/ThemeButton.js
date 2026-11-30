"use client";

import { useTheme } from "../lib/theme";

const LABEL = { system: "Match device", light: "Light", dark: "Dark" };
const NEXT = { system: "Light", light: "Dark", dark: "Match device" };

// A small sun / moon button that switches the colour theme: Match device → Light → Dark → …
function Icon({ theme }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
  if (theme === "dark") {
    return (
      <svg {...common}>
        <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
      </svg>
    );
  }
  if (theme === "light") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export default function ThemeButton({ className = "" }) {
  const { theme, next } = useTheme();
  return (
    <button
      type="button"
      onClick={next}
      title={`Theme: ${LABEL[theme]} (click for ${NEXT[theme]})`}
      aria-label={`Colour theme: ${LABEL[theme]}. Switch to ${NEXT[theme]}.`}
      className={`inline-flex items-center justify-center w-9 h-9 rounded-md border border-line text-ink-soft hover:text-ink hover:bg-paper transition-colors ${className}`}
    >
      <Icon theme={theme} />
    </button>
  );
}
