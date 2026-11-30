// Who may do what. Roles:
//   admin         everything
//   doctor        clinical work (visit notes), bookings, billing, analytics
//   receptionist  front desk: patients, bookings, waiting list, billing, message log (no visit notes)
//   staff         the original front-desk role, kept as it was so existing accounts do not change
//   accountant    billing, payments, revenue reports and exports; sees patient names and contact details only
//                 (no clinical notes, visit records or appointments)
const ROLES = ["admin", "doctor", "receptionist", "accountant", "staff"];

const PERMISSIONS = {
  "patients.write": ["admin", "doctor", "receptionist", "staff"],
  "appointments.read": ["admin", "doctor", "receptionist", "staff"],
  "appointments.write": ["admin", "doctor", "receptionist", "staff"],
  "billing.use": ["admin", "doctor", "receptionist", "staff", "accountant"],
  "billing.manage": ["admin", "accountant"], // void, reverse a payment, price list, revenue report, invoice export
  "analytics.view": ["admin", "doctor", "receptionist", "staff"],
  "messages.view": ["admin", "receptionist", "staff"],
  "export.data": ["admin"], // patient / appointment / message exports
  "import.data": ["admin"], // CSV patient import
};

// Roles that can be booked as "the doctor" of an appointment
const BOOKABLE_ROLES = ["admin", "doctor"];

function can(role, permission) {
  const allowed = PERMISSIONS[permission];
  return Boolean(allowed && allowed.includes(role));
}

const isBookable = (doctor) => Boolean(doctor && BOOKABLE_ROLES.includes(doctor.role));

module.exports = { ROLES, PERMISSIONS, BOOKABLE_ROLES, can, isBookable };
