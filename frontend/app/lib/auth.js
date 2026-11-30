"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { api } from "./api";
import { AUTH_EVENT, USER_KEY, clearSession, getToken, saveSession } from "./session";

const AuthContext = createContext(null);

// The signed-in user (including their clinic) lives in localStorage. useSyncExternalStore keeps React
// in sync with it (including other tabs and forced logouts from api.js) without setting state in an effect.
function subscribe(callback) {
  window.addEventListener("storage", callback);
  window.addEventListener(AUTH_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(AUTH_EVENT, callback);
  };
}

function getStoredUser() {
  try {
    return localStorage.getItem(USER_KEY);
  } catch {
    return null;
  }
}

const getServerUser = () => null;
const subscribeNever = () => () => {};

export function AuthProvider({ children }) {
  const router = useRouter();
  const rawUser = useSyncExternalStore(subscribe, getStoredUser, getServerUser);
  // false during server render / hydration, true once running in the browser
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);

  const user = useMemo(() => {
    if (!rawUser) return null;
    try {
      const parsed = JSON.parse(rawUser);
      // Sessions saved by an older version have no clinic; make the user sign in again
      return parsed && parsed.clinic ? parsed : null;
    } catch {
      return null;
    }
  }, [rawUser]);

  // Stores a session returned by /auth/login or /auth/register
  const setSession = useCallback((data) => {
    const { token, ...userData } = data;
    saveSession(token, userData);
  }, []);

  // Re-reads the account and clinic from the server (e.g. after the admin changes clinic settings)
  const refreshUser = useCallback(async () => {
    const fresh = await api.me();
    const token = getToken();
    if (token) saveSession(token, fresh);
  }, []);

  // Returns { challenge } when the account uses two-step sign-in (then call verifyTwoFactor with the code)
  const login = useCallback(
    async (email, password) => {
      const result = await api.login(email, password);
      if (result.twoFactorRequired) return { challenge: result.challenge };
      setSession(result);
      router.push("/");
      return {};
    },
    [router, setSession]
  );

  const verifyTwoFactor = useCallback(
    async (challenge, code) => {
      const result = await api.verifyTwoFactorLogin(challenge, code);
      const { recoveryCodesLeft, ...session } = result;
      setSession(session);
      router.push(recoveryCodesLeft !== undefined && recoveryCodesLeft <= 3 ? "/account?lowCodes=1" : "/");
      return result;
    },
    [router, setSession]
  );

  // Demo sites: one click into the sample clinic as a role (no account needed)
  const enterDemo = useCallback(
    async (role) => {
      const result = await api.demoLogin(role);
      setSession(result);
      router.push("/");
    },
    [router, setSession]
  );

  const logout = useCallback(() => {
    clearSession();
    router.push("/login");
  }, [router]);

  const value = useMemo(
    () => ({ user, ready, login, verifyTwoFactor, logout, setSession, refreshUser, enterDemo }),
    [user, ready, login, verifyTwoFactor, logout, setSession, refreshUser, enterDemo]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

// For pages that need a signed-in user: redirects to /login when there is none.
export function useRequireAuth() {
  const auth = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (auth.ready && !auth.user) router.replace("/login");
  }, [auth.ready, auth.user, router]);

  return auth;
}

// Like useRequireAuth, but only lets the listed roles in; everyone else is sent to the dashboard.
export function useRequireRole(...roles) {
  const auth = useRequireAuth();
  const router = useRouter();
  const allowed = Boolean(auth.user && roles.includes(auth.user.role));

  useEffect(() => {
    if (auth.ready && auth.user && !allowed) router.replace("/");
  }, [auth.ready, auth.user, allowed, router]);

  return { ...auth, allowed };
}
