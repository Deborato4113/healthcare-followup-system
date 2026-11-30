// The patient's payment link: /pay/<token>. No sign-in. The token is long, random and only ever sent to the
// patient, and these endpoints return only what is on the patient's own invoice.

const Invoice = require("../models/Invoice");
const Clinic = require("../models/Clinic");
const Payment = require("../models/Payment");
const { HttpError, isString, handleError } = require("../utils/http");
const { amountInWords } = require("../utils/money");
const { applyPayment, OPEN } = require("../utils/payments");
const rzp = require("../utils/razorpay");

const TOKEN_RE = /^[a-f0-9]{40}$/;

async function loadInvoice(token) {
  if (!isString(token) || !TOKEN_RE.test(token)) throw new HttpError(404, "This payment link is not valid");
  const invoice = await Invoice.findOne({ payToken: token });
  if (!invoice || invoice.status === "draft") throw new HttpError(404, "This payment link is not valid");
  return invoice;
}

// Clinic with its (encrypted) Razorpay secrets selected
function loadClinicWithSecrets(id) {
  return Clinic.findById(id).select("+billing.onlinePayments.keySecret +billing.onlinePayments.webhookSecret");
}

// GET /api/public/pay/:token
async function getPayPage(req, res) {
  try {
    const invoice = await loadInvoice(req.params.token);
    const clinic = await Clinic.findById(invoice.clinic);
    const online = Boolean(clinic?.billing?.onlinePayments?.enabled && clinic?.billing?.onlinePayments?.keyId);
    const s = invoice.snapshot || {};
    res.json({
      clinic: { name: s.clinicName || clinic?.name, address: s.clinicAddress, phone: s.clinicPhone, email: s.clinicEmail, taxId: s.taxId, taxName: s.taxName },
      doctorName: s.doctorName,
      gstSplit: Boolean(s.gstSplit),
      interState: Boolean(invoice.interState),
      notes: invoice.notes,
      terms: s.terms,
      gross: invoice.gross,
      discountTotal: invoice.discountTotal,
      taxBreakup: invoice.taxBreakup.map((b) => ({ rate: b.rate, taxable: b.taxable, tax: b.tax, cgst: b.cgst, sgst: b.sgst, igst: b.igst })),
      voidReason: invoice.status === "void" ? invoice.voidReason : undefined,
      number: invoice.number,
      status: invoice.status,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      timezone: clinic?.timezone,
      patientName: s.patientName,
      lines: invoice.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, taxRate: l.taxRate, total: l.total })),
      taxableTotal: invoice.taxableTotal,
      taxTotal: invoice.taxTotal,
      cgstTotal: invoice.cgstTotal,
      sgstTotal: invoice.sgstTotal,
      igstTotal: invoice.igstTotal,
      total: invoice.total,
      amountPaid: invoice.amountPaid,
      balance: invoice.total - invoice.amountPaid,
      totalInWords: amountInWords(invoice.total, invoice.currency),
      paymentInstructions: s.paymentInstructions,
      canPayOnline: online && OPEN.includes(invoice.status),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/public/pay/:token/order  -> starts a Razorpay payment for the whole balance
async function createPayOrder(req, res) {
  try {
    const invoice = await loadInvoice(req.params.token);
    if (!OPEN.includes(invoice.status)) throw new HttpError(409, invoice.status === "paid" ? "This invoice is already paid" : "This invoice can no longer be paid");
    const clinic = await loadClinicWithSecrets(invoice.clinic);
    const creds = rzp.credentialsFor(clinic);
    if (!creds) throw new HttpError(409, "Online payment is not available for this clinic. Please pay at the clinic.");

    const balance = invoice.total - invoice.amountPaid;
    let order;
    try {
      order = await rzp.createOrder(creds, {
        amount: balance,
        currency: invoice.currency,
        receipt: `inv_${invoice._id}`,
        notes: { invoiceId: String(invoice._id), clinicId: String(invoice.clinic) },
      });
    } catch (err) {
      console.error("[razorpay] could not create order:", err.message);
      throw new HttpError(502, "Could not start the payment. Please try again in a moment.");
    }

    const s = invoice.snapshot || {};
    res.json({
      keyId: creds.keyId,
      orderId: order.id,
      amount: balance,
      currency: invoice.currency,
      name: s.clinicName || clinic.name,
      description: `Invoice ${invoice.number}`,
      prefill: { name: s.patientName, email: s.patientEmail, contact: s.patientPhone },
    });
  } catch (err) {
    handleError(res, err);
  }
}

/**
 * Checks with Razorpay that a payment really happened for this invoice, then records it.
 * The browser is never trusted: the signature is verified AND the payment and order are fetched from
 * Razorpay, because amount, status and invoice must come from Razorpay, not from the patient's browser.
 */
async function confirmWithRazorpay({ invoice, creds, orderId, paymentId }) {
  const [order, payment] = await Promise.all([rzp.fetchOrder(creds, orderId), rzp.fetchPayment(creds, paymentId)]);

  if (order.notes?.invoiceId !== String(invoice._id)) throw new HttpError(400, "This payment belongs to a different invoice");
  if (payment.order_id !== orderId) throw new HttpError(400, "The payment does not match the order");
  if (payment.currency !== invoice.currency) throw new HttpError(400, "The payment currency does not match");

  // Already recorded (the webhook and the checkout return both report the same payment)
  const known = await Payment.findOne({ clinic: invoice.clinic, "razorpay.paymentId": paymentId });
  if (known) return { payment: known, invoice, duplicate: true };

  let status = payment.status;
  if (status === "authorized") {
    // Accounts without automatic capture need us to capture it
    const captured = await rzp.capturePayment(creds, paymentId, payment.amount, payment.currency);
    status = captured.status;
  }
  if (status !== "captured") throw new HttpError(409, "The payment has not been completed yet");

  return applyPayment({
    invoice,
    amount: payment.amount,
    method: "online",
    reference: paymentId,
    note: payment.method ? `Razorpay (${payment.method})` : "Razorpay",
    razorpay: { orderId, paymentId },
    online: true,
  });
}

// POST /api/public/pay/:token/verify  { orderId, paymentId, signature }  (called when checkout finishes)
async function verifyPayment(req, res) {
  try {
    const { orderId, paymentId, signature } = req.body || {};
    if (![orderId, paymentId, signature].every((v) => isString(v) && v.length > 0 && v.length < 200)) {
      throw new HttpError(400, "Missing payment details");
    }
    const invoice = await loadInvoice(req.params.token);
    const clinic = await loadClinicWithSecrets(invoice.clinic);
    const creds = rzp.credentialsFor(clinic);
    if (!creds) throw new HttpError(409, "Online payment is not available for this clinic");
    if (!rzp.verifyCheckoutSignature(creds.keySecret, orderId, paymentId, signature)) {
      throw new HttpError(400, "The payment could not be verified");
    }

    let result;
    try {
      result = await confirmWithRazorpay({ invoice, creds, orderId, paymentId });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error("[razorpay] verification failed:", err.message);
      throw new HttpError(502, "We could not confirm the payment yet. If money was deducted it will be updated shortly.");
    }
    const fresh = result.invoice;
    res.json({ status: fresh.status, amountPaid: fresh.amountPaid, balance: fresh.total - fresh.amountPaid, duplicate: result.duplicate });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { getPayPage, createPayOrder, verifyPayment, confirmWithRazorpay, loadClinicWithSecrets };
