const express = require("express");
const rateLimit = require("express-rate-limit");
const { demoLogin, demoReset } = require("../controllers/demoController");
const { protect, requireRole } = require("../middleware/auth");

const router = express.Router();

// Entering the demo can rebuild its data, so one address gets a limited number of tries
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many tries. Please wait a few minutes." },
});

router.post("/login", loginLimiter, demoLogin);
router.post("/reset", protect, requireRole("admin"), demoReset);

module.exports = router;
