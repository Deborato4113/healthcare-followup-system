const express = require("express");
const { exportPatients, exportAppointments, exportMessages } = require("../controllers/exportController");
const { protect, requirePermission } = require("../middleware/auth");

const router = express.Router();
router.use(protect, requirePermission("export.data"));
router.get("/patients.csv", exportPatients);
router.get("/appointments.csv", exportAppointments);
router.get("/messages.csv", exportMessages);

module.exports = router;
