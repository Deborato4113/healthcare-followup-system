const express = require("express");
const { getDoctors, createDoctor } = require("../controllers/doctorController");
const { protect } = require("../middleware/auth");

const router = express.Router();

router.use(protect);

router.get("/", getDoctors);
router.post("/", createDoctor);

module.exports = router;
