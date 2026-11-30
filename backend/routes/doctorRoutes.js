const express = require("express");
const {
  getDoctors,
  createDoctor,
  deactivateDoctor,
  updateSchedule,
  addTimeOff,
  removeTimeOff,
  getAvailability,
} = require("../controllers/doctorController");
const { adminResetTwoFactor, adminSignOut } = require("../controllers/securityController");
const { protect, requireRole } = require("../middleware/auth");
const { blockInDemo } = require("../middleware/demo");
const { validateIdParam } = require("../utils/http");

const router = express.Router();

router.use(protect);

router.get("/", getDoctors);
router.post("/", requireRole("admin"), blockInDemo, createDoctor);
router.patch("/:id/deactivate", requireRole("admin"), blockInDemo, validateIdParam, deactivateDoctor);
router.post("/:id/reset-2fa", requireRole("admin"), blockInDemo, validateIdParam, adminResetTwoFactor);
router.post("/:id/sign-out", requireRole("admin"), blockInDemo, validateIdParam, adminSignOut);

// Schedules: admins edit anyone's, doctors edit their own (checked in the controller)
router.get("/:id/availability", validateIdParam, getAvailability);
router.put("/:id/schedule", validateIdParam, updateSchedule);
router.post("/:id/time-off", validateIdParam, addTimeOff);
router.delete("/:id/time-off/:offId", validateIdParam, removeTimeOff);

module.exports = router;
