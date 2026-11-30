const express = require("express");
const { getAuditLog } = require("../controllers/auditController");
const { protect, requireRole } = require("../middleware/auth");

const router = express.Router();

router.use(protect, requireRole("admin"));

router.get("/", getAuditLog);

module.exports = router;
