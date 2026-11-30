const express = require("express");
const { overview } = require("../controllers/analyticsController");
const { protect, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(protect, requirePermission("analytics.view"));
router.get("/overview", overview);

module.exports = router;
