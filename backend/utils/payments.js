// Recording and reversing payments. Shared by staff ("Record payment"), the patient's pay link and the
// Razorpay webhook, so every path follows the same rules:
//   - a payment can never push an invoice past its total (checked atomically in the database update),
//   - the same Razorpay payment can never be counted twice,
//   - payments are never deleted; a mistake is reversed, which keeps the history.

const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const { HttpError } = require("./http");
const { statusFor } = require("./billing");
const { formatMinor } = require("./money");
const { notifyStaff, MONEY } = require("./inbox");

const OPEN = ["unpaid", "partial"];

async function syncStatus(invoice) {
  const status = statusFor(invoice.total, invoice.amountPaid);
  if (status !== invoice.status) {
    await Invoice.updateOne({ _id: invoice._id, status: { $in: ["unpaid", "partial", "paid"] } }, { $set: { status } });
    invoice.status = status;
  }
  return invoice;
}

/**
 * @param {Object} p
 * @param {Object} p.invoice - issued invoice document (status unpaid or partial)
 * @param {number} p.amount - smallest currency unit
 * @param {string} p.method
 * @param {Object} [p.razorpay] - { orderId, paymentId } for online payments
 * @param {boolean} [p.online] - true for payments that already happened (a refused payment becomes "unapplied")
 * @returns {Promise<{payment, invoice, duplicate: boolean}>}
 */
// Tells the clinic that a patient paid online (they are not at the desk, so nobody would otherwise know)
async function alertOnlinePayment(invoice, amount, unapplied) {
  const money = `${invoice.currency || ""} ${formatMinor(amount)}`.trim();
  await notifyStaff(invoice.clinic, unapplied
    ? { type: "payment", title: `Online payment of ${money} needs a refund`, body: `${invoice.number}: it arrived after the invoice was already settled. Refund it in Razorpay.`, link: `/billing/${invoice._id}`, roles: ["admin", "accountant"] }
    : { type: "payment", title: `Payment received: ${money}`, body: `${invoice.number} paid online`, link: `/billing/${invoice._id}`, roles: MONEY });
}

async function applyPayment({ invoice, amount, method, reference, receivedAt, note, userId, razorpay, online = false }) {
  if (!Number.isInteger(amount) || amount < 1) throw new HttpError(400, "Enter an amount greater than zero");
  const open = OPEN.includes(invoice.status);
  const balance = invoice.total - invoice.amountPaid;

  // A payment entered by staff is simply refused when it does not fit. An online payment has ALREADY happened
  // (the patient's money has left their account), so it is always recorded: if it cannot be applied to the
  // invoice it is kept as "unapplied" so the clinic can see it and refund it.
  const fits = open && amount <= balance;
  if (!fits && !online) {
    if (!open) throw new HttpError(409, invoice.status === "paid" ? "This invoice is already fully paid" : "Payments can only be added to issued invoices");
    throw new HttpError(409, "The amount is more than the balance due on this invoice");
  }

  let payment;
  try {
    payment = await Payment.create({
      clinic: invoice.clinic,
      invoice: invoice._id,
      patient: invoice.patient,
      amount,
      currency: invoice.currency,
      method,
      reference,
      receivedAt: receivedAt || new Date(),
      note: fits ? note : "Received after the invoice was already settled. Refund it in Razorpay.",
      recordedBy: userId,
      razorpay,
      status: fits ? "received" : "unapplied",
    });
  } catch (err) {
    if (err && err.code === 11000 && razorpay?.paymentId) {
      // Already recorded (checkout return and webhook both arrived)
      return { payment: null, invoice, duplicate: true };
    }
    throw err;
  }
  if (!fits) {
    await alertOnlinePayment(invoice, amount, true);
    return { payment, invoice, duplicate: false, unapplied: true };
  }

  // The guard `amountPaid <= total - amount` makes the increment fail if another payment got in first
  const updated = await Invoice.findOneAndUpdate(
    { _id: invoice._id, clinic: invoice.clinic, status: { $in: OPEN }, amountPaid: { $lte: invoice.total - amount } },
    { $inc: { amountPaid: amount } },
    { new: true }
  );

  if (!updated) {
    await Payment.updateOne(
      { _id: payment._id },
      online
        ? { $set: { status: "unapplied", note: "Received after the invoice was already settled. Refund it in Razorpay." } }
        : { $set: { status: "reversed", reversedAt: new Date(), reversalReason: "Not applied: the invoice changed while saving" } }
    );
    if (online) {
      await alertOnlinePayment(invoice, amount, true);
      return { payment, invoice, duplicate: false, unapplied: true };
    }
    throw new HttpError(409, "The invoice was updated by someone else. Please check the balance and try again.");
  }

  await syncStatus(updated);
  if (online) await alertOnlinePayment(updated, amount, false);
  return { payment, invoice: updated, duplicate: false };
}

async function reversePayment({ clinicId, paymentId, reason }) {
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, clinic: clinicId, status: "received" },
    { $set: { status: "reversed", reversedAt: new Date(), reversalReason: reason } },
    { new: true }
  );
  if (!payment) throw new HttpError(409, "This payment was not found or has already been reversed");

  const invoice = await Invoice.findOneAndUpdate(
    { _id: payment.invoice, clinic: clinicId },
    { $inc: { amountPaid: -payment.amount } },
    { new: true }
  );
  if (invoice && invoice.status !== "void" && invoice.status !== "draft") await syncStatus(invoice);
  return { payment, invoice };
}

module.exports = { applyPayment, reversePayment, syncStatus, OPEN };
