const express = require("express");
const { verifyWebhook, receiveWhatsAppMessage } = require("../controllers/webhookController");

const router = express.Router();

router.get("/whatsapp", verifyWebhook);
router.post("/whatsapp", receiveWhatsAppMessage);

module.exports = router;
