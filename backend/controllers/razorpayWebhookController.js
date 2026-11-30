// Razorpay calls this when a payment succeeds, even if the patient closed the browser before returning to
// the pay page. Set it up in the Razorpay dashboard (Settings -> Webhooks) with the URL
//   <your backend>/api/webhooks/razorpay/<clinic id>
// and the events "payment.captured" and "order.paid". Each clinic uses its own webhook secret.

const Invoice = require("../models/Invoice");
const { isObjectId } = require("../utils/http");
const rzp = require("../utils/razorpay");
const { confirmWithRazorpay, loadClinicWithSecrets } = require("./publicPayController");

// POST /api/webhooks/razorpay/:clinicId
async function receiveRazorpay(req, res) {
  try {
    const clinicId = req.params.clinicId;
    if (!isObjectId(clinicId)) return res.sendStatus(404);

    const clinic = await loadClinicWithSecrets(clinicId);
    const creds = rzp.credentialsFor(clinic);
    if (!creds || !creds.webhookSecret) return res.sendStatus(404);

    // Anything not signed with this clinic's secret is rejected before it is looked at
    if (!rzp.verifyWebhookSignature(req.rawBody, creds.webhookSecret, req.get("x-razorpay-signature"))) {
      return res.sendStatus(400);
    }

    const event = req.body?.event;
    if (event !== "payment.captured" && event !== "order.paid") return res.json({ ok: true, ignored: event });

    const payment = req.body?.payload?.payment?.entity;
    const orderId = payment?.order_id || req.body?.payload?.order?.entity?.id;
    if (!payment?.id || !orderId) return res.json({ ok: true, ignored: "no payment" });

    // The order (created by us) carries the invoice id; take it from Razorpay, not from the request
    const order = await rzp.fetchOrder(creds, orderId);
    const invoiceId = order.notes?.invoiceId;
    if (!isObjectId(invoiceId)) return res.json({ ok: true, ignored: "not an invoice order" });

    const invoice = await Invoice.findOne({ _id: invoiceId, clinic: clinic._id });
    if (!invoice) return res.json({ ok: true, ignored: "unknown invoice" });

    await confirmWithRazorpay({ invoice, creds, orderId, paymentId: payment.id });
    res.json({ ok: true });
  } catch (err) {
    // A non-2xx answer makes Razorpay retry later, which is what we want for temporary problems
    console.error("[razorpay webhook]", err.message);
    res.sendStatus(err.status && err.status < 500 && err.status !== 409 ? 200 : 500);
  }
}

module.exports = { receiveRazorpay };
