"use client";

import { useEffect, useSyncExternalStore } from "react";

// Light, dark, or follow the device. The choice is a light per-browser convenience kept in localStorage
// (it can be empty or blocked, so every access is wrapped).
const KEY = "clinic_theme";
const listeners = new Set();

const read = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
};
const subscribe = (cb) => {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
};

export function setTheme(value) {
  try {
    if (value === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch {
    /* storage blocked: the choice lasts until the page is closed */
  }
  applyTheme(value);
  listeners.forEach((cb) => cb());
}

function isDark(theme) {
  return theme === "dark" || (theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
}

function applyTheme(theme) {
  const dark = isDark(theme);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, read, () => "system");
  return { theme, setTheme, next: () => setTheme(theme === "system" ? "light" : theme === "light" ? "dark" : "system") };
}

// Mounted once in the layout: keeps the page in step with the choice and with the device setting
export function ThemeApplier() {
  const { theme } = useTheme();
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);
  return null;
}

// Runs before the first paint (inline in <head>) so a dark page does not flash white
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${KEY}");var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){}})()`;
