import { clearSession, getToken } from "./session";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:5000/api";

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Cannot reach the server. Check your connection and try again.");
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    // Expired / invalid token on an authenticated call: drop the session so the
    // route guard sends the user back to the login page.
    if (res.status === 401 && auth) clearSession();
    throw new Error(data.message || `Request failed (${res.status})`);
  }

  return data;
}

function withQuery(path, params) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== "" && v != null));
  const qs = new URLSearchParams(clean).toString();
  return qs ? `${path}?${qs}` : path;
}

// Downloads a file that needs the sign-in token (a plain link cannot send it)
async function download(path, filename) {
  const token = getToken();
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error("Cannot reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) clearSession();
    throw new Error(data.message || `Download failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  // auth
  setupStatus: () => request("/auth/setup-status", { auth: false }),
  // Demo sites only: enter the sample clinic as a role, and put its sample data back
  demoLogin: (role) => request("/demo/login", { method: "POST", body: { role }, auth: false }),
  resetDemo: () => request("/demo/reset", { method: "POST" }),
  regions: () => request("/auth/regions", { auth: false }),
  login: (email, password) => request("/auth/login", { method: "POST", body: { email, password }, auth: false }),
  register: (payload) => request("/auth/register", { method: "POST", body: payload, auth: false }),
  me: () => request("/auth/me"),

  // password and two-step sign-in
  verifyTwoFactorLogin: (challenge, code) => request("/auth/2fa/verify", { method: "POST", body: { challenge, code }, auth: false }),
  forgotPassword: (email) => request("/auth/forgot-password", { method: "POST", body: { email }, auth: false }),
  resetPassword: (token, password) => request("/auth/reset-password", { method: "POST", body: { token, password }, auth: false }),
  changePassword: (currentPassword, newPassword) => request("/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),
  signOutEverywhere: () => request("/auth/sign-out-everywhere", { method: "POST" }),
  twoFactorStatus: () => request("/auth/2fa"),
  setupTwoFactor: () => request("/auth/2fa/setup", { method: "POST" }),
  enableTwoFactor: (code) => request("/auth/2fa/enable", { method: "POST", body: { code } }),
  disableTwoFactor: (password, code) => request("/auth/2fa/disable", { method: "POST", body: { password, code } }),
  newRecoveryCodes: (password, code) => request("/auth/2fa/recovery-codes", { method: "POST", body: { password, code } }),
  resetUserTwoFactor: (id) => request(`/doctors/${id}/reset-2fa`, { method: "POST" }),
  signOutUser: (id) => request(`/doctors/${id}/sign-out`, { method: "POST" }),

  // CSV import, background jobs
  importPatients: (csv, dryRun) => request("/import/patients", { method: "POST", body: { csv, dryRun } }),
  getJobs: (params = {}) => request(withQuery("/jobs", params)),
  retryJob: (id) => request(`/jobs/${id}/retry`, { method: "POST" }),

  // clinic settings + audit log
  getClinic: () => request("/clinic"),
  updateClinic: (payload) => request("/clinic", { method: "PUT", body: payload }),
  getAuditLog: (params = {}) => request(withQuery("/audit", params)),

  // patients
  getPatients: (search = "") => request(withQuery("/patients", { search })),
  getPatient: (id) => request(`/patients/${id}`),
  getPatientProfile: (id) => request(`/patients/${id}/profile`),
  createPatient: (payload) => request("/patients", { method: "POST", body: payload }),
  updatePatient: (id, payload) => request(`/patients/${id}`, { method: "PUT", body: payload }),
  deletePatient: (id) => request(`/patients/${id}`, { method: "DELETE" }),

  // paged patient list: { items, total, page, pages, limit }
  getPatientsPage: (params = {}) => request(withQuery("/patients", { page: 1, ...params })),

  // doctors, schedules, availability
  getDoctors: () => request("/doctors"),
  createDoctor: (payload) => request("/doctors", { method: "POST", body: payload }),
  deactivateDoctor: (id) => request(`/doctors/${id}/deactivate`, { method: "PATCH" }),
  updateSchedule: (id, payload) => request(`/doctors/${id}/schedule`, { method: "PUT", body: payload }),
  addTimeOff: (id, payload) => request(`/doctors/${id}/time-off`, { method: "POST", body: payload }),
  removeTimeOff: (id, offId) => request(`/doctors/${id}/time-off/${offId}`, { method: "DELETE" }),
  getAvailability: (id, date) => request(withQuery(`/doctors/${id}/availability`, { date })),

  // appointments
  getTodaysAppointments: () => request("/appointments/today"),
  getToday: () => request("/today"),
  setArrival: (id, arrived) => request(`/appointments/${id}/arrival`, { method: "PATCH", body: { arrived } }),
  sendReminder: (id) => request(`/appointments/${id}/remind`, { method: "POST" }),
  undoStatus: (id) => request(`/appointments/${id}/undo`, { method: "POST" }),
  getAppointments: (params = {}) => request(withQuery("/appointments", params)),
  createAppointment: (payload) => request("/appointments", { method: "POST", body: payload }),
  updateAppointmentStatus: (id, status, cancelReason) =>
    request(`/appointments/${id}/status`, { method: "PATCH", body: { status, cancelReason } }),
  rescheduleAppointment: (id, scheduledAt) =>
    request(`/appointments/${id}/reschedule`, { method: "PATCH", body: { scheduledAt } }),
  getNoShowAnalytics: (params = {}) => request(withQuery("/appointments/analytics/no-show-rate", params)),

  // waiting list + feedback (staff)
  getWaitlist: (status = "") => request(withQuery("/waitlist", { status })),
  addToWaitlist: (payload) => request("/waitlist", { method: "POST", body: payload }),
  updateWaitlistEntry: (id, status) => request(`/waitlist/${id}`, { method: "PATCH", body: { status } }),
  getFeedback: (params = {}) => request(withQuery("/feedback", params)),

  // public pages (no sign-in): online booking, feedback link, unsubscribe link
  publicClinic: (slug) => request(`/public/clinics/${encodeURIComponent(slug)}`, { auth: false }),
  publicAvailability: (slug, doctor, date) =>
    request(withQuery(`/public/clinics/${encodeURIComponent(slug)}/availability`, { doctor, date }), { auth: false }),
  publicBook: (slug, payload) =>
    request(`/public/clinics/${encodeURIComponent(slug)}/book`, { method: "POST", body: payload, auth: false }),
  publicJoinWaitlist: (slug, payload) =>
    request(`/public/clinics/${encodeURIComponent(slug)}/waitlist`, { method: "POST", body: payload, auth: false }),
  getFeedbackForm: (token) => request(`/public/feedback/${encodeURIComponent(token)}`, { auth: false }),
  submitFeedback: (token, payload) =>
    request(`/public/feedback/${encodeURIComponent(token)}`, { method: "POST", body: payload, auth: false }),
  getUnsubscribe: (token) => request(`/public/unsubscribe/${encodeURIComponent(token)}`, { auth: false }),
  postUnsubscribe: (token) =>
    request(`/public/unsubscribe/${encodeURIComponent(token)}`, { method: "POST", auth: false }),

  // billing (all amounts are whole numbers of paise / cents)
  getServices: (all = false) => request(withQuery("/billing/services", all ? { all: "1" } : {})),
  createService: (payload) => request("/billing/services", { method: "POST", body: payload }),
  updateService: (id, payload) => request(`/billing/services/${id}`, { method: "PUT", body: payload }),
  getInvoices: (params = {}) => request(withQuery("/billing/invoices", params)),
  getInvoice: (id) => request(`/billing/invoices/${id}`),
  createInvoice: (payload) => request("/billing/invoices", { method: "POST", body: payload }),
  updateInvoice: (id, payload) => request(`/billing/invoices/${id}`, { method: "PUT", body: payload }),
  deleteInvoice: (id) => request(`/billing/invoices/${id}`, { method: "DELETE" }),
  issueInvoice: (id) => request(`/billing/invoices/${id}/issue`, { method: "POST" }),
  voidInvoice: (id, reason) => request(`/billing/invoices/${id}/void`, { method: "POST", body: { reason } }),
  sendInvoice: (id) => request(`/billing/invoices/${id}/send`, { method: "POST" }),
  addPayment: (id, payload) => request(`/billing/invoices/${id}/payments`, { method: "POST", body: payload }),
  reversePayment: (id, reason) => request(`/billing/payments/${id}/reverse`, { method: "POST", body: { reason } }),
  getRevenueReport: (params = {}) => request(withQuery("/billing/reports/revenue", params)),
  downloadInvoiceRegister: (params = {}) => download(withQuery("/billing/export/invoices.csv", params), "invoices.csv"),

  // patient payment link (no sign-in)
  publicPay: (token) => request(`/public/pay/${encodeURIComponent(token)}`, { auth: false }),
  publicPayOrder: (token) => request(`/public/pay/${encodeURIComponent(token)}/order`, { method: "POST", auth: false }),
  publicPayVerify: (token, payload) =>
    request(`/public/pay/${encodeURIComponent(token)}/verify`, { method: "POST", body: payload, auth: false }),

  // in-app alerts
  getNotifications: (params = {}) => request(withQuery("/notifications", params)),
  unreadCount: () => request("/notifications/unread-count"),
  markNotificationRead: (id) => request(`/notifications/${id}/read`, { method: "POST" }),
  markAllNotificationsRead: () => request("/notifications/read-all", { method: "POST" }),

  // analytics, message delivery log, exports
  getAnalyticsOverview: (params = {}) => request(withQuery("/analytics/overview", params)),
  getMessages: (params = {}) => request(withQuery("/messages", params)),
  getMessageSummary: (params = {}) => request(withQuery("/messages/summary", params)),
  downloadExport: (kind, params = {}) => download(withQuery(`/export/${kind}.csv`, params), `${kind}.csv`),

  // visits (consultation records)
  startVisit: (appointment) => request("/visits/start", { method: "POST", body: { appointment } }),
  getVisit: (id) => request(`/visits/${id}`),
  updateVisit: (id, payload) => request(`/visits/${id}`, { method: "PUT", body: payload }),
};

export { getToken };
