// Invoice maths and numbering. Pure functions where possible so they are easy to test.
// All amounts are whole numbers in the smallest currency unit (paise / cents).

const { DateTime } = require("luxon");
const Counter = require("../models/Counter");
const { HttpError, isString } = require("./http");
const { isMinorAmount } = require("./money");

const MAX_LINES = 50;

// Tax for one line, rounded half-up to the smallest unit. The rate is a percent with at most 2 decimals
// (e.g. 2.5, 18); it is converted to hundredths of a percent first so no floating point error creeps in.
function taxOn(taxable, rate) {
  return Math.round((taxable * Math.round(rate * 100)) / 10000);
}

/**
 * Validates invoice lines coming from the client and calculates every amount on the server.
 * The client never sends totals, tax or taxable amounts; those are always recomputed here.
 *
 * @param {Array} rawLines - [{ description, quantity, unitPrice, discount?, taxRate?, code?, service? }]
 * @param {Object} opts - { gstSplit: boolean, interState: boolean }
 */
function computeInvoice(rawLines, { gstSplit = false, interState = false } = {}) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw new HttpError(400, "Add at least one item to the invoice");
  if (rawLines.length > MAX_LINES) throw new HttpError(400, `An invoice can have at most ${MAX_LINES} items`);

  const lines = rawLines.map((raw, i) => {
    const n = i + 1;
    if (!raw || typeof raw !== "object") throw new HttpError(400, `Item ${n} is not valid`);
    if (!isString(raw.description) || !raw.description.trim()) throw new HttpError(400, `Item ${n} needs a description`);
    if (raw.description.length > 200) throw new HttpError(400, `Item ${n}: the description is too long`);
    if (!Number.isInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 10000) {
      throw new HttpError(400, `Item ${n}: quantity must be a whole number from 1 to 10000`);
    }
    if (!isMinorAmount(raw.unitPrice)) throw new HttpError(400, `Item ${n}: the price is not valid`);

    const gross = raw.quantity * raw.unitPrice;
    if (!isMinorAmount(gross)) throw new HttpError(400, `Item ${n}: the amount is too large`);

    const discount = raw.discount === undefined || raw.discount === null ? 0 : raw.discount;
    if (!Number.isInteger(discount) || discount < 0 || discount > gross) {
      throw new HttpError(400, `Item ${n}: the discount cannot be more than the item amount`);
    }

    const taxRate = raw.taxRate === undefined || raw.taxRate === null ? 0 : raw.taxRate;
    if (typeof taxRate !== "number" || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100 || Math.round(taxRate * 100) / 100 !== taxRate) {
      throw new HttpError(400, `Item ${n}: the tax rate must be between 0 and 100 with at most 2 decimals`);
    }
    if (raw.code !== undefined && raw.code !== null && (!isString(raw.code) || raw.code.length > 20)) {
      throw new HttpError(400, `Item ${n}: the code is not valid`);
    }

    const taxable = gross - discount;
    const tax = taxOn(taxable, taxRate);
    return {
      service: raw.service || undefined,
      description: raw.description.trim(),
      code: raw.code ? raw.code.trim() : undefined,
      quantity: raw.quantity,
      unitPrice: raw.unitPrice,
      discount,
      taxRate,
      taxable,
      tax,
      total: taxable + tax,
      _gross: gross,
    };
  });

  // Tax summary by rate, with the GST split when the clinic uses it
  const byRate = new Map();
  for (const l of lines) {
    const row = byRate.get(l.taxRate) || { rate: l.taxRate, taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 };
    row.taxable += l.taxable;
    row.tax += l.tax;
    byRate.set(l.taxRate, row);
  }
  const taxBreakup = [...byRate.values()].sort((a, b) => a.rate - b.rate);
  for (const row of taxBreakup) {
    if (!gstSplit) continue;
    if (interState) {
      row.igst = row.tax;
    } else {
      row.cgst = Math.round(row.tax / 2);
      row.sgst = row.tax - row.cgst;
    }
  }

  const sum = (key) => lines.reduce((s, l) => s + l[key], 0);
  const sumRows = (key) => taxBreakup.reduce((s, r) => s + r[key], 0);
  const totals = {
    gross: lines.reduce((s, l) => s + l._gross, 0),
    discountTotal: sum("discount"),
    taxableTotal: sum("taxable"),
    taxTotal: sum("tax"),
    cgstTotal: sumRows("cgst"),
    sgstTotal: sumRows("sgst"),
    igstTotal: sumRows("igst"),
  };
  totals.total = totals.taxableTotal + totals.taxTotal;
  if (!isMinorAmount(totals.total)) throw new HttpError(400, "The invoice total is too large");

  return {
    lines: lines.map(({ _gross, ...l }) => l),
    taxBreakup,
    ...totals,
  };
}

// Status of an issued invoice from what has been paid
function statusFor(total, amountPaid) {
  if (amountPaid >= total) return "paid";
  if (amountPaid > 0) return "partial";
  return "unpaid";
}

// India's financial year runs April to March ("2026-27"); everywhere else it is the calendar year ("2026").
function financialYear(date, tz, country) {
  const dt = DateTime.fromJSDate(date, { zone: tz });
  if (String(country).toUpperCase() === "IN") {
    const start = dt.month >= 4 ? dt.year : dt.year - 1;
    return { label: `${start}-${String((start + 1) % 100).padStart(2, "0")}`, short: `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}` };
  }
  return { label: String(dt.year), short: String(dt.year) };
}

// "INV/26-27/00001". India's GST rules allow at most 16 characters, letters, digits, "/" and "-";
// a prefix of up to 4 characters and 5 digits fits exactly.
function formatInvoiceNumber(prefix, fy, seq) {
  return `${prefix || "INV"}/${fy.short}/${String(seq).padStart(5, "0")}`;
}

// Takes the next number for this clinic and financial year. The counter is incremented in one atomic
// operation, so concurrent invoices can never share a number.
async function nextInvoiceNumber(clinic, issueDate) {
  const fy = financialYear(issueDate, clinic.timezone, clinic.country);
  const counter = await Counter.findOneAndUpdate(
    { _id: `invoice:${clinic._id}:${fy.label}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  );
  return { number: formatInvoiceNumber(clinic.billing?.invoicePrefix, fy, counter.seq), seq: counter.seq, financialYear: fy.label };
}

module.exports = { computeInvoice, statusFor, financialYear, formatInvoiceNumber, nextInvoiceNumber, taxOn, MAX_LINES };
