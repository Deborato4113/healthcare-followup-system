const express = require("express");
const { overview } = require("../controllers/todayController");
const { protect, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(protect, requirePermission("appointments.read"));
router.get("/", overview);

module.exports = router;
