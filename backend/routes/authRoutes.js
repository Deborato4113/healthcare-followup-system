const express = require("express");
const rateLimit = require("express-rate-limit");
const { register, login, me, setupStatus, regions } = require("../controllers/authController");
const {
  forgotPassword,
  resetPassword,
  changePassword,
  signOutEverywhere,
  verifyLogin,
  twoFactorStatus,
  setupTwoFactor,
  enableTwoFactor,
  disableTwoFactor,
  regenerateRecoveryCodes,
} = require("../controllers/securityController");
const { protect } = require("../middleware/auth");
const { blockInDemo } = require("../middleware/demo");

const router = express.Router();

const limiter = (limit, windowMinutes = 15) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many attempts. Please try again in a few minutes." },
  });

// Slows down password guessing / account creation spam from one IP
const authLimiter = limiter(20);
// Code guessing and reset-email spam get their own, stricter buckets
const codeLimiter = limiter(10);
const resetLimiter = limiter(5);

router.get("/setup-status", setupStatus);
router.get("/regions", regions);
router.get("/me", protect, me);
router.post("/register", authLimiter, register);
router.post("/login", authLimiter, login);

// Password
router.post("/forgot-password", resetLimiter, forgotPassword);
router.post("/reset-password", resetLimiter, resetPassword);
router.post("/change-password", protect, blockInDemo, authLimiter, changePassword);
router.post("/sign-out-everywhere", protect, blockInDemo, signOutEverywhere);

// Two-step sign-in
router.post("/2fa/verify", codeLimiter, verifyLogin);
router.get("/2fa", protect, twoFactorStatus);
router.post("/2fa/setup", protect, blockInDemo, setupTwoFactor);
router.post("/2fa/enable", protect, blockInDemo, codeLimiter, enableTwoFactor);
router.post("/2fa/disable", protect, blockInDemo, codeLimiter, disableTwoFactor);
router.post("/2fa/recovery-codes", protect, blockInDemo, codeLimiter, regenerateRecoveryCodes);

module.exports = router;
