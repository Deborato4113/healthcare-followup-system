const express = require("express");
const { listJobs, retry } = require("../controllers/jobController");
const { protect, requireRole } = require("../middleware/auth");
const { blockInDemo } = require("../middleware/demo");
const { validateIdParam } = require("../utils/http");

const router = express.Router();
router.use(protect, requireRole("admin"));
router.get("/", listJobs);
router.post("/:id/retry", blockInDemo, validateIdParam, retry);

module.exports = router;
