const express = require("express");
const { getFeedback } = require("../controllers/feedbackController");
const { protect, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(protect, requirePermission("analytics.view"));
router.get("/", getFeedback);

module.exports = router;
