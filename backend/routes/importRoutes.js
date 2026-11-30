const express = require("express");
const { importPatients } = require("../controllers/importController");
const { protect, requirePermission } = require("../middleware/auth");
const { blockInDemo } = require("../middleware/demo");

const router = express.Router();

// A spreadsheet is bigger than the usual 100 KB request limit, so this route has its own body parser
router.use(express.json({ limit: "5mb" }));
router.use(protect, requirePermission("import.data"), blockInDemo);
router.post("/patients", importPatients);

module.exports = router;
