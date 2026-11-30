// Guards for the demo clinic (see utils/demo.js). Both only act when the signed-in clinic is the demo.

// Refuses things that would touch real accounts, secrets or bulk data.
// Usage: router.post("/change-password", protect, blockInDemo, handler)
function blockInDemo(req, res, next) {
  if (req.clinic && req.clinic.isDemo) {
    return res.status(403).json({ message: "This is turned off in the demo, so nothing real can be changed." });
  }
  next();
}

// Writes in the demo are limited per person, so one visitor cannot fill the database.
// Kept in memory: on serverless hosting each instance counts for itself, which is still a useful brake.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_WRITES = Number(process.env.DEMO_MAX_WRITES_PER_HOUR) || 300;
const writes = new Map();

function demoWriteLimit(req, res, next) {
  if (!req.clinic || !req.clinic.isDemo || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const key = String(req.user?._id || req.ip);
  const now = Date.now();
  const entry = writes.get(key);
  if (!entry || now - entry.start > WINDOW_MS) {
    // Drop old entries now and then so the map cannot grow without end
    if (writes.size > 5000) for (const [k, v] of writes) if (now - v.start > WINDOW_MS) writes.delete(k);
    writes.set(key, { start: now, count: 1 });
    return next();
  }
  entry.count += 1;
  if (entry.count > MAX_WRITES) {
    return res.status(429).json({ message: "That is a lot of changes for a demo. Please slow down, or try again in a while." });
  }
  next();
}

module.exports = { blockInDemo, demoWriteLimit };
