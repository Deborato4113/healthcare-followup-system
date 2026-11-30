require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const connectDB = require("./config/db");
const { startCronJobs } = require("./jobs/reminderJobs");
const { onJobFailed, stopWorker } = require("./utils/queue");
const { alertAdminsOfFailedJob } = require("./controllers/jobController");

const authRoutes = require("./routes/authRoutes");
const patientRoutes = require("./routes/patientRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const webhookRoutes = require("./routes/webhookRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const clinicRoutes = require("./routes/clinicRoutes");
const visitRoutes = require("./routes/visitRoutes");
const auditRoutes = require("./routes/auditRoutes");
const publicRoutes = require("./routes/publicRoutes");
const waitlistRoutes = require("./routes/waitlistRoutes");
const feedbackRoutes = require("./routes/feedbackRoutes");
const billingRoutes = require("./routes/billingRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const analyticsRoutes = require("./routes/analyticsRoutes");
const messageRoutes = require("./routes/messageRoutes");
const exportRoutes = require("./routes/exportRoutes");
const importRoutes = require("./routes/importRoutes");
const jobRoutes = require("./routes/jobRoutes");
const todayRoutes = require("./routes/todayRoutes");
const demoRoutes = require("./routes/demoRoutes");

const isProd = process.env.NODE_ENV === "production";

// ---- Startup configuration checks --------------------------------------------------
const missing = ["MONGODB_URI", "JWT_SECRET"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing required environment variable(s): ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET must be at least 32 characters long");
  process.exit(1);
}
if (isProd && !process.env.WHATSAPP_APP_SECRET) {
  console.warn("WHATSAPP_APP_SECRET is not set: incoming WhatsApp webhooks will be rejected in production");
}

const app = express();

// Needed for correct client IPs (rate limiting) when running behind Render/Railway/Nginx etc.
if (process.env.TRUST_PROXY) app.set("trust proxy", parseInt(process.env.TRUST_PROXY, 10) || 1);

app.use(helmet());

// Comma-separated list of allowed frontend origins, e.g. https://clinic.example.com
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // No Origin header = server-to-server (e.g. Meta webhooks) or curl
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
  })
);

// Keep the raw body so the WhatsApp webhook signature can be verified
const jsonBody = express.json({
  limit: "100kb",
  verify: (req, res, buf) => {
    req.rawBody = buf;
  },
});
// Imports carry a whole spreadsheet, so they skip this parser and use their own, larger limit
app.use((req, res, next) => (req.path.startsWith("/api/import/") ? next() : jsonBody(req, res, next)));

app.get("/api/health", (req, res) => res.json({ status: "ok", time: new Date().toISOString() }));

app.use("/api/auth", authRoutes);
app.use("/api/patients", patientRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/webhooks", webhookRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/clinic", clinicRoutes);
app.use("/api/visits", visitRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/waitlist", waitlistRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/today", todayRoutes);
app.use("/api/demo", demoRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/export", exportRoutes);
app.use("/api/import", importRoutes);
app.use("/api/jobs", jobRoutes);

// API documentation: a readable page at /api/docs and the raw OpenAPI file at /api/docs/openapi.json.
// Set API_DOCS=false to switch it off.
if (process.env.API_DOCS !== "false") {
  const swaggerUi = require("swagger-ui-express");
  const { buildSpec } = require("./docs/openapi");
  const spec = buildSpec();
  app.get("/api/docs/openapi.json", (req, res) => res.json(spec));
  app.use(
    "/api/docs",
    // The docs page needs its own scripts and styles; everything else keeps the strict default policy
    helmet({ contentSecurityPolicy: { directives: { "script-src": ["'self'"], "style-src": ["'self'", "'unsafe-inline'"], "img-src": ["'self'", "data:"] } } }),
    swaggerUi.serve,
    swaggerUi.setup(spec, { customSiteTitle: "Healthcare Follow-up API", swaggerOptions: { persistAuthorization: false } })
  );
}

app.use("/api", (req, res) => res.status(404).json({ message: "Not found" }));

// Generic error handler (last middleware): bad JSON bodies, too-large bodies, anything unexpected
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return res.status(400).json({ message: "Invalid JSON body" });
  if (err.type === "entity.too.large") return res.status(413).json({ message: "Request body too large" });
  console.error(err.stack);
  res.status(500).json({ message: "Something went wrong on the server" });
});

const PORT = process.env.PORT || 5000;

async function start() {
  await connectDB();

  // Scheduled tasks and the job queue worker. Safe to run on every instance (each run is queued once);
  // set ENABLE_CRON=false on an instance that should only serve web requests.
  if (process.env.ENABLE_CRON !== "false") {
    onJobFailed(alertAdminsOfFailedJob);
    startCronJobs();
  }

  const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

  function shutdown(signal) {
    console.log(`${signal} received, shutting down...`);
    // Let a job in progress finish, then stop accepting requests
    stopWorker()
      .catch(() => {})
      .finally(() => server.close(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10000).unref();
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});

if (require.main === module) {
  start();
}

module.exports = { app };
