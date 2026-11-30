const express = require("express");
const rateLimit = require("express-rate-limit");
const c = require("../controllers/publicController");
const pay = require("../controllers/publicPayController");

const router = express.Router();

const limiter = (limit, windowMinutes, message) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
  });

// Reading is cheap; anything that creates records is much stricter
const readLimiter = limiter(240, 15, "Too many requests. Please slow down.");
const writeLimiter = limiter(Number(process.env.PUBLIC_WRITE_LIMIT) || 10, 60, "Too many attempts from this connection. Please try again later.");

router.get("/clinics/:slug", readLimiter, c.getClinicPage);
router.get("/clinics/:slug/availability", readLimiter, c.getPublicAvailability);
router.post("/clinics/:slug/book", writeLimiter, c.publicBook);
router.post("/clinics/:slug/waitlist", writeLimiter, c.publicJoinWaitlist);

router.get("/feedback/:token", readLimiter, c.getFeedbackForm);
router.post("/feedback/:token", writeLimiter, c.submitFeedback);

router.get("/unsubscribe/:token", readLimiter, c.getUnsubscribe);
router.post("/unsubscribe/:token", writeLimiter, c.postUnsubscribe);

// Patient payment link
const payLimiter = limiter(Number(process.env.PUBLIC_PAY_LIMIT) || 40, 60, "Too many attempts from this connection. Please try again later.");
router.get("/pay/:token", readLimiter, pay.getPayPage);
router.post("/pay/:token/order", payLimiter, pay.createPayOrder);
router.post("/pay/:token/verify", payLimiter, pay.verifyPayment);

module.exports = router;
