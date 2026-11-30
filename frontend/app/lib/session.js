// Browser session storage helpers shared by api.js and auth.js.
// A custom event is dispatched on every change so React can re-render (see auth.js).

export const TOKEN_KEY = "clinic_token";
export const USER_KEY = "clinic_user";
export const AUTH_EVENT = "clinic-auth-change";

export function getToken() {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // storage unavailable - nothing to clear
  }
  window.dispatchEvent(new Event(AUTH_EVENT));
}
