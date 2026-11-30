const express = require("express");
const { verifyWebhook, receiveWhatsAppMessage, receiveResendEvent } = require("../controllers/webhookController");

const { receiveRazorpay } = require("../controllers/razorpayWebhookController");

const router = express.Router();

router.get("/whatsapp", verifyWebhook);
router.post("/whatsapp", receiveWhatsAppMessage);

router.post("/resend", receiveResendEvent);
router.post("/razorpay/:clinicId", receiveRazorpay);

module.exports = router;
