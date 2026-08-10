const express = require("express");
const {
  createAppointment,
  getAppointments,
  getTodaysAppointments,
  updateAppointmentStatus,
  getNoShowAnalytics,
} = require("../controllers/appointmentController");
const { protect } = require("../middleware/auth");

const router = express.Router();

router.use(protect);

router.post("/", createAppointment);
router.get("/", getAppointments);
router.get("/today", getTodaysAppointments);
router.get("/analytics/no-show-rate", getNoShowAnalytics);
router.patch("/:id/status", updateAppointmentStatus);

module.exports = router;
