const express = require("express");
const { getWaitlist, addToWaitlist, updateWaitlistEntry } = require("../controllers/waitlistController");
const { protect, requirePermission } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();
router.use(protect, requirePermission("appointments.read"));

router.get("/", getWaitlist);
router.post("/", requirePermission("appointments.write"), addToWaitlist);
router.patch("/:id", requirePermission("appointments.write"), validateIdParam, updateWaitlistEntry);

module.exports = router;
