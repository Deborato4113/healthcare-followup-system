// Mirrors backend/utils/permissions.js. This only decides what to SHOW; the server enforces every rule.
export const ROLE_LABELS = {
  admin: "Admin",
  doctor: "Doctor",
  receptionist: "Receptionist",
  accountant: "Accountant",
  staff: "Staff (front desk)",
};

const PERMISSIONS = {
  "patients.write": ["admin", "doctor", "receptionist", "staff"],
  "appointments.read": ["admin", "doctor", "receptionist", "staff"],
  "appointments.write": ["admin", "doctor", "receptionist", "staff"],
  "billing.use": ["admin", "doctor", "receptionist", "staff", "accountant"],
  "billing.manage": ["admin", "accountant"],
  "analytics.view": ["admin", "doctor", "receptionist", "staff"],
  "messages.view": ["admin", "receptionist", "staff"],
  "export.data": ["admin"],
  "import.data": ["admin"],
};

export function can(role, permission) {
  return Boolean(PERMISSIONS[permission]?.includes(role));
}

// Only admins and doctors can be the doctor of an appointment
export const isBookable = (doctor) => Boolean(doctor && ["admin", "doctor"].includes(doctor.role));
