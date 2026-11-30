const express = require("express");
const { getClinic, updateClinic } = require("../controllers/clinicController");
const { protect, requireRole } = require("../middleware/auth");

const router = express.Router();

router.use(protect);

router.get("/", getClinic);
router.put("/", requireRole("admin"), updateClinic);

module.exports = router;
