const express = require("express");
const {
  createAppointment,
  getAppointments,
  getTodaysAppointments,
  updateAppointmentStatus,
  undoStatusChange,
  setArrival,
  sendReminderNow,
  rescheduleAppointment,
  getNoShowAnalytics,
} = require("../controllers/appointmentController");
const { protect, requirePermission } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();

router.use(protect);

const read = requirePermission("appointments.read");
const write = requirePermission("appointments.write");

router.post("/", write, createAppointment);
router.get("/", read, getAppointments);
router.get("/today", read, getTodaysAppointments);
router.get("/analytics/no-show-rate", requirePermission("analytics.view"), getNoShowAnalytics);
router.patch("/:id/status", write, validateIdParam, updateAppointmentStatus);
router.post("/:id/undo", write, validateIdParam, undoStatusChange);
router.patch("/:id/arrival", write, validateIdParam, setArrival);
router.post("/:id/remind", write, validateIdParam, sendReminderNow);
router.patch("/:id/reschedule", write, validateIdParam, rescheduleAppointment);

module.exports = router;
