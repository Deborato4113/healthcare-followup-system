const express = require("express");
const { startVisit, getVisit, updateVisit } = require("../controllers/visitController");
const { protect, requireRole } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();

// Clinical records: doctors and admins only (front-desk staff cannot read consultation notes)
router.use(protect, requireRole("admin", "doctor"));

router.post("/start", startVisit);
router.get("/:id", validateIdParam, getVisit);
router.put("/:id", validateIdParam, updateVisit);

module.exports = router;
