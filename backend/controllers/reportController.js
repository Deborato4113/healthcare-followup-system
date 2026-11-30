const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const { HttpError, handleError } = require("../utils/http");
const { dayRange } = require("../utils/time");
const { buildRevenueReport } = require("../utils/reports");
const { DateTime } = require("luxon");

const MAX_RANGE_DAYS = 400;
const MAX_ROWS = 100000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/billing/reports/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD   (admin)
// Defaults to the current month in the clinic's timezone.
async function revenueReport(req, res) {
  try {
    const tz = req.clinic.timezone;
    const today = DateTime.now().setZone(tz);
    const from = req.query.from || today.startOf("month").toISODate();
    const to = req.query.to || today.toISODate();
    if (!YMD.test(from) || !YMD.test(to)) throw new HttpError(400, "Use dates like 2026-04-01");

    const fromR = dayRange(from, tz);
    const toR = dayRange(to, tz);
    if (!fromR || !toR) throw new HttpError(400, "Invalid date range");
    if (fromR.start > toR.end) throw new HttpError(400, "The start date must be before the end date");
    const days = Math.round((toR.end - fromR.start) / 86400000);
    if (days > MAX_RANGE_DAYS) throw new HttpError(400, "Choose a range of at most 13 months");

    const clinic = req.clinicId;
    const [invoices, payments, open, voidedCount] = await Promise.all([
      Invoice.find({ clinic, status: { $in: ["unpaid", "partial", "paid"] }, issueDate: { $gte: fromR.start, $lte: toR.end } })
        .select("total taxableTotal taxTotal discountTotal issueDate lines taxBreakup snapshot")
        .limit(MAX_ROWS + 1)
        .lean(),
      Payment.find({ clinic, status: "received", receivedAt: { $gte: fromR.start, $lte: toR.end } })
        .select("amount method receivedAt")
        .limit(MAX_ROWS + 1)
        .lean(),
      Invoice.find({ clinic, status: { $in: ["unpaid", "partial"] } })
        .select("number total amountPaid issueDate dueDate snapshot")
        .limit(MAX_ROWS + 1)
        .lean(),
      Invoice.countDocuments({ clinic, status: "void", voidedAt: { $gte: fromR.start, $lte: toR.end } }),
    ]);
    if (invoices.length > MAX_ROWS || payments.length > MAX_ROWS || open.length > MAX_ROWS) {
      throw new HttpError(400, "That range has too much data to report on at once. Choose a shorter range.");
    }

    res.json({
      currency: req.clinic.currency,
      gstSplit: Boolean(req.clinic.billing?.gstSplit) && String(req.clinic.country).toUpperCase() === "IN",
      taxName: req.clinic.billing?.taxName || "Tax",
      ...buildRevenueReport({ invoices, payments, open, voidedCount, from, to, tz }),
    });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { revenueReport };
