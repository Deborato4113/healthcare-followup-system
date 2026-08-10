const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:5000/api";

function getToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("clinic_token");
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.message || `Request failed (${res.status})`);
  }

  return data;
}

export const api = {
  login: (email, password) => request("/auth/login", { method: "POST", body: { email, password }, auth: false }),
  register: (payload) => request("/auth/register", { method: "POST", body: payload, auth: false }),

  getPatients: (search = "") => request(`/patients${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  getPatient: (id) => request(`/patients/${id}`),
  createPatient: (payload) => request("/patients", { method: "POST", body: payload }),
  updatePatient: (id, payload) => request(`/patients/${id}`, { method: "PUT", body: payload }),
  deletePatient: (id) => request(`/patients/${id}`, { method: "DELETE" }),

  getDoctors: () => request("/doctors"),
  createDoctor: (payload) => request("/doctors", { method: "POST", body: payload }),

  getTodaysAppointments: () => request("/appointments/today"),
  getAppointments: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/appointments${qs ? `?${qs}` : ""}`);
  },
  createAppointment: (payload) => request("/appointments", { method: "POST", body: payload }),
  updateAppointmentStatus: (id, status, cancelReason) =>
    request(`/appointments/${id}/status`, { method: "PATCH", body: { status, cancelReason } }),
  getNoShowAnalytics: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/appointments/analytics/no-show-rate${qs ? `?${qs}` : ""}`);
  },
};

export { getToken };
