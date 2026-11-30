// OpenAPI 3 description of the API, served at /api/docs (readable page) and /api/docs/openapi.json.
// tests/phase5.test.js checks that every route the server has is listed here, so it cannot fall behind.

const ROLE_TEXT = {
  public: "No sign-in. Rate-limited.",
  signedIn: "Any signed-in account.",
  webhook: "Called by the provider. Requests are checked with the provider's signature.",
};

// ---- Reusable shapes ------------------------------------------------------------------
const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const int = (description, extra = {}) => ({ type: "integer", description, ...extra });
const bool = (description) => ({ type: "boolean", description });
const obj = (properties, required = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const arr = (items, description) => ({ type: "array", items, ...(description ? { description } : {}) });
const id = (description = "Id (24 hex characters)") => str(description, { pattern: "^[a-f0-9]{24}$" });
const date = (description = "Date in the clinic's timezone, YYYY-MM-DD") => str(description, { format: "date" });
const dateTime = (description) => str(description, { format: "date-time" });

const schemas = {
  Error: obj({ message: str("What went wrong, in plain words") }, ["message"]),
  Page: obj({ total: int("Matching records"), page: int("This page (from 1)"), pages: int("Number of pages"), limit: int("Records per page") }),
  User: obj({
    _id: id(),
    name: str("Name"),
    email: str("Email"),
    role: str("Role", { enum: ["admin", "doctor", "receptionist", "accountant", "staff"] }),
    twoFactorEnabled: bool("Two-step sign-in is on"),
    clinic: { type: "object", description: "The clinic: name, timezone, currency, settings, billing summary" },
  }),
  SignedIn: { allOf: [{ $ref: "#/components/schemas/User" }, obj({ token: str("Bearer token for the Authorization header") })] },
  TwoFactorChallenge: obj({
    twoFactorRequired: { type: "boolean", enum: [true] },
    challenge: str("Short-lived (5 min) token to send to /api/auth/2fa/verify with the code"),
  }),
  PatientInput: obj(
    {
      name: str("Full name"),
      phone: str("Phone; local numbers get the clinic's country code, stored as +91XXXXXXXXXX"),
      email: str("Email"),
      dob: date("Date of birth"),
      gender: str("Gender", { enum: ["male", "female", "other", "unspecified"] }),
      bloodGroup: str("Blood group", { enum: ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] }),
      allergies: arr({ type: "string" }),
      currentMedications: arr({ type: "string" }),
      notes: str("Brief history (max 2000 characters)"),
      preferredChannel: str("How to message them", { enum: ["whatsapp", "sms", "email"] }),
      language: str("Message language", { enum: ["en", "hi"] }),
      messagingOptOut: bool("The patient asked not to receive messages"),
    },
    ["name", "phone", "email"]
  ),
  Patient: { allOf: [{ $ref: "#/components/schemas/PatientInput" }, obj({ _id: id(), createdAt: dateTime("Added on") })] },
  AppointmentInput: obj(
    {
      patient: id("Patient id"),
      doctor: id("Doctor id"),
      scheduledAt: str("Start: 'YYYY-MM-DDTHH:mm' in clinic time, or an ISO date-time"),
      durationMinutes: int("Length; default is the doctor's slot length"),
      reason: str("Reason for the visit"),
      repeat: obj({ every: str("", { enum: ["week", "2weeks", "month"] }), count: int("How many visits in total (2-12)") }),
    },
    ["patient", "doctor", "scheduledAt"]
  ),
  ImportResult: obj({
    dryRun: bool("True when nothing was saved"),
    rows: int("Patient rows in the file"),
    ready: int("Rows that can be (or were) imported"),
    imported: int("Rows saved (only when dryRun is false)"),
    errors: int("Rows with problems"),
    duplicates: int("Rows skipped because the phone number already exists"),
    columns: arr({ type: "string" }, "Columns recognised"),
    unknownColumns: arr({ type: "string" }, "Columns ignored"),
    problems: arr(obj({ row: int("Spreadsheet row (heading = 1)"), kind: str("", { enum: ["error", "duplicate"] }), message: str("") })),
    preview: arr(obj({ row: int(""), name: str(""), phone: str(""), email: str("") })),
  }),
};

// ---- Building operations from a compact table ---------------------------------------------
const pagingQuery = {
  page: int("Page number (from 1). Without it, list endpoints return a plain array (older behaviour)."),
  limit: int("Records per page (max 100)"),
};
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

function op(method, path, tag, summary, { access = "signedIn", body, query, description, response, status = 200, csv } = {}) {
  const params = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  for (const [name, schema] of Object.entries(query || {})) params.push({ name, in: "query", required: false, schema });

  const accessText = ROLE_TEXT[access] || `Roles: ${access}.`;
  const operation = {
    tags: [tag],
    summary,
    description: [description, `**Access:** ${accessText}`].filter(Boolean).join("\n\n"),
    parameters: params.length ? params : undefined,
    responses: {
      [status]: csv
        ? { description: "CSV file (UTF-8 with BOM, opens in Excel)", content: { "text/csv": { schema: { type: "string" } } } }
        : { description: "OK", content: { "application/json": { schema: response || { type: "object" } } } },
      400: { description: "The request is not valid", content: { "application/json": { schema: ref("Error") } } },
      ...(access === "public" || access === "webhook" ? {} : { 401: { description: "Not signed in, or the session has ended" }, 403: { description: "This role may not do this" } }),
      429: { description: "Too many requests" },
    },
  };
  if (access !== "public" && access !== "webhook") operation.security = [{ bearerAuth: [] }];
  if (body) operation.requestBody = { required: true, content: { "application/json": { schema: body } } };
  return { method: method.toLowerCase(), path, operation };
}

const FRONT = "admin, doctor, receptionist, staff";
const BILL = "admin, doctor, receptionist, staff, accountant";
const MANAGE = "admin, accountant";
const range = { from: date("From (inclusive)"), to: date("To (inclusive)") };

const OPS = [
  // ---- Health & auth
  op("GET", "/api/health", "System", "Is the server up?", { access: "public" }),
  op("GET", "/api/auth/setup-status", "Sign-in", "Whether a clinic exists yet, whether sign-up is open, and whether this is a demo site", { access: "public" }),
  op("GET", "/api/auth/regions", "Sign-in", "Country defaults (timezone, currency, calling code) for the sign-up form", { access: "public" }),
  op("POST", "/api/auth/register", "Sign-in", "Create a clinic with its first admin", {
    access: "public",
    status: 201,
    body: obj({ clinicName: str(""), name: str(""), email: str(""), password: str("8+ characters"), country: str("ISO code, e.g. IN"), timezone: str(""), currency: str("") }, ["clinicName", "name", "email", "password"]),
    response: ref("SignedIn"),
  }),
  op("POST", "/api/auth/login", "Sign-in", "Sign in with email and password", {
    access: "public",
    description: "If two-step sign-in is on, the answer is a challenge instead of a token: send it with the code to /api/auth/2fa/verify.",
    body: obj({ email: str(""), password: str("") }, ["email", "password"]),
    response: { oneOf: [ref("SignedIn"), ref("TwoFactorChallenge")] },
  }),
  op("POST", "/api/demo/login", "Sign-in", "Enter the demo clinic as a role (demo sites only)", {
    access: "public",
    description: "Exists only when the server runs with DEMO_MODE=on (404 otherwise). Gives a 12-hour session in a clinic full of sample data; nothing real is ever sent from it.",
    body: obj({ role: str("admin, doctor, receptionist or accountant") }, ["role"]),
    response: ref("SignedIn"),
  }),
  op("POST", "/api/demo/reset", "System", "Put the demo clinic's sample data back (demo admin only)", {
    access: "admin",
    description: "Refused outside the demo clinic, and within two minutes of the last reset.",
  }),
  op("POST", "/api/auth/2fa/verify", "Sign-in", "Second step: the 6-digit code (or a recovery code)", {
    access: "public",
    description: "Five wrong codes lock the step for 15 minutes. Each code works once.",
    body: obj({ challenge: str("From /api/auth/login"), code: str("123456 or a recovery code like k7f3-9xq2-mw4p") }, ["challenge", "code"]),
    response: ref("SignedIn"),
  }),
  op("GET", "/api/auth/me", "Sign-in", "The signed-in account and its clinic", { response: ref("User") }),
  op("POST", "/api/auth/forgot-password", "Password", "Email a password reset link", {
    access: "public",
    description: "Always answers the same way, whether or not the address has an account. The link works once, for one hour.",
    body: obj({ email: str("") }, ["email"]),
  }),
  op("POST", "/api/auth/reset-password", "Password", "Set a new password with the emailed link", {
    access: "public",
    description: "Signs the account out everywhere. Two-step sign-in (if on) is still needed afterwards.",
    body: obj({ token: str("From the link"), password: str("8+ characters") }, ["token", "password"]),
  }),
  op("POST", "/api/auth/change-password", "Password", "Change your own password", {
    description: "Other devices are signed out; the answer carries a new token for this one.",
    body: obj({ currentPassword: str(""), newPassword: str("") }, ["currentPassword", "newPassword"]),
    response: obj({ message: str(""), token: str("") }),
  }),
  op("POST", "/api/auth/sign-out-everywhere", "Password", "End every session of your account (this one too)"),
  op("GET", "/api/auth/2fa", "Two-step sign-in", "Is it on, and how many recovery codes are left", {
    response: obj({ enabled: bool(""), enabledAt: dateTime(""), recoveryCodesLeft: int("") }),
  }),
  op("POST", "/api/auth/2fa/setup", "Two-step sign-in", "Start setup: a new secret and QR code", {
    description: "Nothing changes until /enable confirms a code. The setup expires after 30 minutes.",
    response: obj({ secret: str("Base32, for typing in by hand"), otpauthUrl: str(""), qrSvg: str("QR code as SVG markup") }),
  }),
  op("POST", "/api/auth/2fa/enable", "Two-step sign-in", "Confirm a code and turn it on", {
    body: obj({ code: str("6 digits") }, ["code"]),
    response: obj({ message: str(""), recoveryCodes: arr({ type: "string" }, "Shown once only") }),
  }),
  op("POST", "/api/auth/2fa/disable", "Two-step sign-in", "Turn it off", { body: obj({ password: str(""), code: str("") }, ["password", "code"]) }),
  op("POST", "/api/auth/2fa/recovery-codes", "Two-step sign-in", "Make new recovery codes (the old ones stop working)", {
    body: obj({ password: str(""), code: str("") }, ["password", "code"]),
    response: obj({ recoveryCodes: arr({ type: "string" }) }),
  }),

  // ---- Clinic & team
  op("GET", "/api/clinic", "Clinic", "Clinic settings"),
  op("PUT", "/api/clinic", "Clinic", "Change clinic settings (hours, messaging, booking page, billing, Razorpay keys)", {
    access: "admin",
    description: "Razorpay secrets are write-only: they are never returned.",
    body: { type: "object" },
  }),
  op("GET", "/api/doctors", "Team", "Accounts in the clinic (doctors and staff)"),
  op("POST", "/api/doctors", "Team", "Add an account", {
    access: "admin",
    status: 201,
    body: obj({ name: str(""), email: str(""), password: str(""), specialization: str(""), role: str("", { enum: ["admin", "doctor", "receptionist", "accountant", "staff"] }) }, ["name", "email", "password"]),
  }),
  op("PATCH", "/api/doctors/{id}/deactivate", "Team", "Deactivate an account (it can no longer sign in)", { access: "admin" }),
  op("POST", "/api/doctors/{id}/reset-2fa", "Team", "Turn off two-step sign-in for someone who lost their phone", { access: "admin" }),
  op("POST", "/api/doctors/{id}/sign-out", "Team", "Sign an account out of every device", { access: "admin" }),
  op("GET", "/api/doctors/{id}/availability", "Team", "Free slots of a doctor on a day", { query: { date: date() } }),
  op("PUT", "/api/doctors/{id}/schedule", "Team", "Set a doctor's weekly hours and slot length", {
    description: "Admins may edit anyone; a doctor only their own.",
    body: obj({ weeklyHours: arr(obj({ day: int("1 = Monday … 7 = Sunday"), start: str("HH:mm"), end: str("HH:mm") })), slotMinutes: int("5-120, or null for the clinic default") }),
  }),
  op("POST", "/api/doctors/{id}/time-off", "Team", "Add time off", { status: 201, body: obj({ from: str("Date or date-time"), to: str(""), reason: str("") }, ["from", "to"]) }),
  op("DELETE", "/api/doctors/{id}/time-off/{offId}", "Team", "Remove time off"),

  // ---- Patients
  op("GET", "/api/patients", "Patients", "List or search patients", {
    query: { search: str("Name, phone or email"), sort: str("", { enum: ["recent", "name"] }), optedOut: str("1 = only opted-out patients"), ...pagingQuery },
    description: "Accountants get names and contact details only (no clinical fields).",
    response: { oneOf: [arr(ref("Patient")), { allOf: [ref("Page"), obj({ items: arr(ref("Patient")) })] }] },
  }),
  op("POST", "/api/patients", "Patients", "Add a patient", { access: FRONT, status: 201, body: ref("PatientInput"), response: ref("Patient") }),
  op("GET", "/api/patients/{id}", "Patients", "One patient", { response: ref("Patient") }),
  op("PUT", "/api/patients/{id}", "Patients", "Change a patient", { access: FRONT, body: ref("PatientInput"), response: ref("Patient") }),
  op("DELETE", "/api/patients/{id}", "Patients", "Delete a patient", { access: "admin" }),
  op("GET", "/api/patients/{id}/profile", "Patients", "Patient with appointments, visits, messages and invoices"),
  op("POST", "/api/import/patients", "Patients", "Import patients from a CSV file", {
    access: "admin",
    description:
      "Send the file's text. With dryRun true (default) the file is only checked. Columns: name, phone, email (required); dob, gender, blood group, allergies, medications, notes, language, preferred channel, opted out. Up to 5000 rows; existing phone numbers are skipped. Request limit 5 MB.",
    body: obj({ csv: str("The whole CSV file as text"), dryRun: bool("Check only (default true)") }, ["csv"]),
    response: ref("ImportResult"),
  }),

  // ---- Appointments & visits
  op("GET", "/api/appointments", "Appointments", "List appointments", {
    access: FRONT,
    query: { status: str("", { enum: ["scheduled", "confirmed", "completed", "no-show", "cancelled"] }), doctor: id(), patient: id(), ...range, q: str("Patient name or phone"), order: str("", { enum: ["asc", "desc"] }), ...pagingQuery },
  }),
  op("POST", "/api/appointments", "Appointments", "Book an appointment (optionally repeating)", { access: FRONT, status: 201, body: ref("AppointmentInput") }),
  op("GET", "/api/appointments/today", "Appointments", "Today's appointments (clinic time)", { access: FRONT }),
  op("GET", "/api/appointments/analytics/no-show-rate", "Analytics", "No-show rate (older summary)", { access: FRONT }),
  op("PATCH", "/api/appointments/{id}/status", "Appointments", "Confirm, complete, cancel or mark no-show", {
    access: FRONT,
    body: obj({ status: str("", { enum: ["scheduled", "confirmed", "completed", "no-show", "cancelled"] }), cancelReason: str("") }, ["status"]),
  }),
  op("POST", "/api/appointments/{id}/undo", "Appointments", "Undo the last Done / No-show / Attended", {
    access: FRONT,
    description: "Within two minutes of the change, and only if nothing else has happened since (409 otherwise, including when a bill exists).",
  }),
  op("PATCH", "/api/appointments/{id}/arrival", "Appointments", "Mark a patient as arrived (or undo it)", {
    access: FRONT,
    description: "Only for scheduled or confirmed appointments.",
    body: obj({ arrived: bool("true = the patient has arrived") }, ["arrived"]),
  }),
  op("POST", "/api/appointments/{id}/remind", "Appointments", "Send the reminder now", {
    access: FRONT,
    description: "Sends the usual reminder by the patient's channel. Once every 10 minutes per appointment; refused for patients who opted out and for past or finished appointments.",
    response: obj({ sent: bool("The reminder went out"), channel: str("Channel used"), at: dateTime("Sent at") }),
  }),
  op("GET", "/api/today", "Appointments", "Today's overview: schedule, arrivals, follow-ups due, unpaid invoices, setup checklist", {
    access: FRONT,
    description: "One call for the home screen. Counts and times use the clinic's timezone. `unpaidInvoices` is null for roles without billing; `setup` is only filled in for admins.",
    response: obj({
      now: dateTime("Server time"),
      date: date(),
      timezone: str("Clinic timezone"),
      counts: obj({ total: int(""), expected: int("Not arrived yet"), waiting: int("Arrived, not yet seen"), done: int(""), noShow: int(""), cancelled: int("") }),
      appointments: arr({ type: "object" }),
      followUps: arr(obj({ visitId: id(), patient: { type: "object" }, doctor: { type: "object" }, followUpDate: dateTime("Follow-up date"), daysOverdue: int("Days past the follow-up date (0 = due today)") }), "Patients due a check-up who have not booked since"),
      waitlist: int("Waiting-list entries"),
      unpaidInvoices: int("Unpaid or part-paid invoices"),
      setup: obj({ items: arr(obj({ key: str("Step"), done: bool("Done") })), slug: str("Booking page address") }),
    }),
  }),
  op("PATCH", "/api/appointments/{id}/reschedule", "Appointments", "Move an appointment", { access: FRONT, body: obj({ scheduledAt: str(""), durationMinutes: int("") }, ["scheduledAt"]) }),
  op("POST", "/api/visits/start", "Visits", "Open the visit record for an appointment", { access: "admin, doctor", body: obj({ appointment: id() }, ["appointment"]) }),
  op("GET", "/api/visits/{id}", "Visits", "A visit record (notes, vitals, prescription)", { access: "admin, doctor" }),
  op("PUT", "/api/visits/{id}", "Visits", "Save a visit record", { access: "admin, doctor", body: { type: "object" } }),

  // ---- Waiting list & feedback
  op("GET", "/api/waitlist", "Waiting list", "Patients waiting for an earlier slot", { access: FRONT }),
  op("POST", "/api/waitlist", "Waiting list", "Add a patient to the waiting list", {
    access: FRONT,
    status: 201,
    body: obj({ patient: id(), doctor: id(), from: date(), to: date(), note: str("") }, ["patient", "doctor", "from", "to"]),
  }),
  op("PATCH", "/api/waitlist/{id}", "Waiting list", "Close or reopen an entry", { access: FRONT, body: obj({ status: str("") }, ["status"]) }),
  op("GET", "/api/feedback", "Analytics", "Patient ratings and comments", { access: FRONT, query: range }),

  // ---- Billing
  op("GET", "/api/billing/services", "Billing", "Price list", { access: BILL }),
  op("POST", "/api/billing/services", "Billing", "Add a service to the price list", { access: MANAGE, status: 201, body: { type: "object" } }),
  op("PUT", "/api/billing/services/{id}", "Billing", "Change a service", { access: MANAGE, body: { type: "object" } }),
  op("GET", "/api/billing/invoices", "Billing", "List invoices with totals", {
    access: BILL,
    query: { status: str("", { enum: ["draft", "unpaid", "partial", "paid", "void"] }), patient: id(), ...range, q: str("Number or patient"), ...pagingQuery },
  }),
  op("POST", "/api/billing/invoices", "Billing", "Create an invoice (draft, or issued with issue:true)", {
    access: BILL,
    status: 201,
    description: "Send lines with description, quantity, unit price (minor units, e.g. paise), discount and tax rate. The server works out every total.",
    body: { type: "object" },
  }),
  op("GET", "/api/billing/invoices/{id}", "Billing", "One invoice with its payments", { access: BILL }),
  op("PUT", "/api/billing/invoices/{id}", "Billing", "Change a draft", { access: BILL, body: { type: "object" } }),
  op("DELETE", "/api/billing/invoices/{id}", "Billing", "Delete a draft", { access: BILL }),
  op("POST", "/api/billing/invoices/{id}/issue", "Billing", "Issue a draft (gives it its number)", { access: BILL }),
  op("POST", "/api/billing/invoices/{id}/void", "Billing", "Void an invoice", { access: MANAGE, body: obj({ reason: str("") }, ["reason"]) }),
  op("POST", "/api/billing/invoices/{id}/send", "Billing", "Email the invoice and pay link to the patient", { access: BILL }),
  op("POST", "/api/billing/invoices/{id}/payments", "Billing", "Record a payment", {
    access: BILL,
    status: 201,
    body: obj({ amount: int("Minor units"), method: str("", { enum: ["cash", "upi", "card", "bank", "insurance", "other"] }), reference: str(""), receivedAt: str("") }, ["amount", "method"]),
  }),
  op("POST", "/api/billing/payments/{id}/reverse", "Billing", "Reverse a payment (kept on record)", { access: MANAGE, body: obj({ reason: str("") }, ["reason"]) }),
  op("GET", "/api/billing/reports/revenue", "Billing", "Revenue report", { access: MANAGE, query: range }),
  op("GET", "/api/billing/export/invoices.csv", "Exports", "Invoice register", { access: MANAGE, query: range, csv: true }),

  // ---- Analytics, messages, alerts, exports
  op("GET", "/api/analytics/overview", "Analytics", "Attendance, busy times, reminders, doctors, patients, delivery", { access: FRONT, query: { ...range, doctor: id() } }),
  op("GET", "/api/messages", "Messages", "Message log with delivery status", {
    access: "admin, receptionist, staff",
    query: { status: str("", { enum: ["sent", "delivered", "read", "failed", "skipped"] }), channel: str("", { enum: ["whatsapp", "sms", "email"] }), type: str(""), patient: id(), ...range, ...pagingQuery },
  }),
  op("GET", "/api/messages/summary", "Messages", "Delivery rates", { access: "admin, receptionist, staff", query: range }),
  op("GET", "/api/notifications", "Alerts", "Your alerts", { query: { unread: str("1 = unread only"), ...pagingQuery } }),
  op("GET", "/api/notifications/unread-count", "Alerts", "Number of unread alerts"),
  op("POST", "/api/notifications/{id}/read", "Alerts", "Mark one alert read"),
  op("POST", "/api/notifications/read-all", "Alerts", "Mark all alerts read"),
  op("GET", "/api/export/patients.csv", "Exports", "All patients", { access: "admin", csv: true }),
  op("GET", "/api/export/appointments.csv", "Exports", "Appointments", { access: "admin", csv: true, query: { ...range, status: str(""), doctor: id() } }),
  op("GET", "/api/export/messages.csv", "Exports", "Message log", { access: "admin", csv: true, query: { ...range, status: str(""), channel: str(""), type: str("") } }),
  op("GET", "/api/audit", "System", "Audit log: who did what", { access: "admin", query: pagingQuery }),
  op("GET", "/api/jobs", "System", "Background jobs (reminder runs, backups) and their results", {
    access: "admin",
    query: { status: str("", { enum: ["queued", "running", "done", "failed"] }), name: str(""), ...pagingQuery },
  }),
  op("POST", "/api/jobs/{id}/retry", "System", "Run a failed job again", { access: "admin" }),

  // ---- Public pages (patients)
  op("GET", "/api/public/clinics/{slug}", "Public", "Clinic details for the online booking page", { access: "public" }),
  op("GET", "/api/public/clinics/{slug}/availability", "Public", "Free slots", { access: "public", query: { doctor: id(), date: date() } }),
  op("POST", "/api/public/clinics/{slug}/book", "Public", "Book online", { access: "public", status: 201, body: { type: "object" } }),
  op("POST", "/api/public/clinics/{slug}/waitlist", "Public", "Join the waiting list online", { access: "public", status: 201, body: { type: "object" } }),
  op("GET", "/api/public/feedback/{token}", "Public", "Feedback form details", { access: "public" }),
  op("POST", "/api/public/feedback/{token}", "Public", "Leave a rating", { access: "public", status: 201, body: obj({ rating: int("1-5"), comment: str("") }, ["rating"]) }),
  op("GET", "/api/public/unsubscribe/{token}", "Public", "Unsubscribe page details", { access: "public" }),
  op("POST", "/api/public/unsubscribe/{token}", "Public", "Stop (or restart) messages", { access: "public" }),
  op("GET", "/api/public/pay/{token}", "Public", "Invoice for the patient pay page", { access: "public" }),
  op("POST", "/api/public/pay/{token}/order", "Public", "Start a Razorpay payment", { access: "public" }),
  op("POST", "/api/public/pay/{token}/verify", "Public", "Confirm a Razorpay payment", {
    access: "public",
    body: obj({ orderId: str(""), paymentId: str(""), signature: str("") }, ["orderId", "paymentId", "signature"]),
  }),

  // ---- Webhooks
  op("GET", "/api/webhooks/whatsapp", "Webhooks", "Meta's webhook verification handshake", { access: "webhook" }),
  op("POST", "/api/webhooks/whatsapp", "Webhooks", "WhatsApp replies and delivery receipts", { access: "webhook" }),
  op("POST", "/api/webhooks/resend", "Webhooks", "Email delivered / bounced / complained (Resend)", { access: "webhook" }),
  op("POST", "/api/webhooks/razorpay/{clinicId}", "Webhooks", "Razorpay payment events", { access: "webhook" }),
];

function buildSpec({ serverUrl } = {}) {
  const paths = {};
  for (const { method, path, operation } of OPS) {
    paths[path] = paths[path] || {};
    paths[path][method] = operation;
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "Healthcare Follow-up API",
      version: "5.0.0",
      description:
        "The API behind the clinic dashboard. Sign in with POST /api/auth/login and send the token as `Authorization: Bearer <token>`.\n\n" +
        "Every record belongs to the signed-in account's clinic; one clinic can never see another's data. " +
        "Money is in minor units (paise, cents). Dates without a time are in the clinic's timezone.",
    },
    servers: [{ url: serverUrl || "/" }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas,
    },
    paths,
  };
}

module.exports = { buildSpec, OPS };
