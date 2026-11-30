const express = require("express");
const s = require("../controllers/serviceController");
const i = require("../controllers/invoiceController");
const r = require("../controllers/reportController");
const { protect, requirePermission } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();

// Anyone with billing access can issue invoices and take payments. Voiding, reversing payments,
// the price list and every report need "billing.manage" (admins and accountants) - see utils/permissions.js.
router.use(protect, requirePermission("billing.use"));

router.get("/services", s.listServices);
router.post("/services", requirePermission("billing.manage"), s.createService);
router.put("/services/:id", requirePermission("billing.manage"), validateIdParam, s.updateService);

router.get("/invoices", i.listInvoices);
router.post("/invoices", i.createInvoice);
router.get("/invoices/:id", validateIdParam, i.getInvoice);
router.put("/invoices/:id", validateIdParam, i.updateInvoice);
router.delete("/invoices/:id", validateIdParam, i.deleteDraft);
router.post("/invoices/:id/issue", validateIdParam, i.issueInvoice);
router.post("/invoices/:id/void", requirePermission("billing.manage"), validateIdParam, i.voidInvoice);
router.post("/invoices/:id/send", validateIdParam, i.sendInvoice);
router.post("/invoices/:id/payments", validateIdParam, i.addPayment);
router.post("/payments/:id/reverse", requirePermission("billing.manage"), validateIdParam, i.reverse);

router.get("/reports/revenue", requirePermission("billing.manage"), r.revenueReport);
router.get("/export/invoices.csv", requirePermission("billing.manage"), i.exportInvoices);

module.exports = router;
