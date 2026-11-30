const express = require("express");
const { listMessages, messageSummary } = require("../controllers/messageController");
const { protect, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(protect, requirePermission("messages.view"));
router.get("/", listMessages);
router.get("/summary", messageSummary);

module.exports = router;
