const express = require("express");
const {
  createPatient,
  getPatients,
  getPatientById,
  getPatientProfile,
  updatePatient,
  deletePatient,
} = require("../controllers/patientController");
const { protect, requireRole, requirePermission } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();

router.use(protect); // all patient routes require staff login

router.post("/", requirePermission("patients.write"), createPatient);
router.get("/", getPatients);
router.get("/:id/profile", validateIdParam, getPatientProfile);
router.get("/:id", validateIdParam, getPatientById);
router.put("/:id", requirePermission("patients.write"), validateIdParam, updatePatient);
router.delete("/:id", requireRole("admin"), validateIdParam, deletePatient);

module.exports = router;
