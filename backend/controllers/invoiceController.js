const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const Service = require("../models/Service");
const { HttpError, isObjectId, isString, escapeRegex, handleError } = require("../utils/http");
const { parseClinicDate, dayRange, DAY_MS } = require("../utils/time");
const { computeInvoice, nextInvoiceNumber, statusFor } = require("../utils/billing");
const { amountInWords, formatMinor } = require("../utils/money");
const { applyPayment, reversePayment, OPEN } = require("../utils/payments");
const { toCsv } = require("../utils/csv");
const { notifyPatient, frontendUrl } = require("../utils/notify");
const { compose } = require("../utils/messages");
const { formatDoctor, escapeHtml } = require("../utils/text");
const { DateTime } = require("luxon");
const { audit } = require("../utils/audit");
const { parsePaging, pageInfo } = require("../utils/paginate");

const STATUSES = ["draft", "unpaid", "partial", "paid", "void"];
const METHODS = ["cash", "upi", "card", "bank", "insurance", "other"]; // "online" is only created by Razorpay

const usesGstSplit = (clinic) => String(clinic.country).toUpperCase() === "IN" && Boolean(clinic.billing?.gstSplit);

function payLink(invoice) {
  return `${frontendUrl()}/pay/${invoice.payToken}`;
}

// What the screens need: the stored invoice plus the balance, the amount in words and the pay link
function present(invoice, clinic) {
  const o = typeof invoice.toObject === "function" ? invoice.toObject() : { ...invoice };
  o.balance = o.total - o.amountPaid;
  o.totalInWords = amountInWords(o.total, o.currency);
  o.canPayOnline = Boolean(clinic?.billing?.onlinePayments?.enabled && clinic?.billing?.onlinePayments?.keyId) && OPEN.includes(o.status);
  o.payLink = OPEN.includes(o.status) ? payLink(o) : undefined;
  return o;
}

// ---- Building an invoice from a request -------------------------------------------------------------------

async function resolveLines(req, rawLines) {
  if (!Array.isArray(rawLines)) throw new HttpError(400, "Add at least one item to the invoice");
  const ids = [...new Set(rawLines.map((l) => l && l.service).filter(Boolean))];
  if (ids.some((id) => !isObjectId(id))) throw new HttpError(400, "Invalid service");
  const services = ids.length ? await Service.find({ _id: { $in: ids }, clinic: req.clinicId }) : [];
  const byId = new Map(services.map((s) => [String(s._id), s]));

  return rawLines.map((l, i) => {
    if (!l || typeof l !== "object") throw new HttpError(400, `Item ${i + 1} is not valid`);
    const svc = l.service ? byId.get(String(l.service)) : null;
    if (l.service && !svc) throw new HttpError(400, `Item ${i + 1}: that service was not found`);
    // A service fills in whatever the form left out; anything typed on the form wins
    return {
      service: svc ? svc._id : undefined,
      description: l.description !== undefined ? l.description : svc?.name,
      code: l.code !== undefined ? l.code : svc?.code,
      quantity: l.quantity === undefined ? 1 : l.quantity,
      unitPrice: l.unitPrice !== undefined ? l.unitPrice : svc?.price,
      discount: l.discount,
      taxRate: l.taxRate !== undefined ? l.taxRate : svc?.taxRate,
    };
  });
}

// Validates a create/update request and returns the fields to store
async function buildFields(req, body, { existing } = {}) {
  const clinic = req.clinic;
  const fields = {};

  if (!existing) {
    if (!isObjectId(body.patient)) throw new HttpError(400, "Choose a patient");
    const patient = await Patient.findOne({ _id: body.patient, clinic: req.clinicId });
    if (!patient) throw new HttpError(404, "Patient not found");
    fields.patient = patient._id;

    if (body.appointment !== undefined && body.appointment !== null && body.appointment !== "") {
      if (!isObjectId(body.appointment)) throw new HttpError(400, "Invalid appointment");
      const appt = await Appointment.findOne({ _id: body.appointment, clinic: req.clinicId });
      if (!appt) throw new HttpError(404, "Appointment not found");
      if (String(appt.patient) !== String(patient._id)) throw new HttpError(400, "That appointment belongs to a different patient");
      if (appt.status === "cancelled") throw new HttpError(400, "A cancelled appointment cannot be billed");
      fields.appointment = appt._id;
      fields.doctor = appt.doctor;
    }
  }

  if (body.doctor !== undefined && body.doctor !== null && body.doctor !== "") {
    if (!isObjectId(body.doctor)) throw new HttpError(400, "Invalid doctor");
    const doc = await Doctor.findOne({ _id: body.doctor, clinic: req.clinicId });
    if (!doc) throw new HttpError(404, "Doctor not found");
    fields.doctor = doc._id;
  } else if (!existing && !fields.doctor && req.user.role === "doctor") {
    fields.doctor = req.user._id;
  }

  const gstSplit = usesGstSplit(clinic);
  const interState = gstSplit && (body.interState !== undefined ? body.interState === true : Boolean(existing?.interState));
  if (body.interState !== undefined && typeof body.interState !== "boolean") throw new HttpError(400, "Invalid interState value");
  fields.interState = interState;

  const rawLines = body.lines !== undefined ? await resolveLines(req, body.lines) : null;
  if (rawLines || !existing) {
    Object.assign(fields, computeInvoice(rawLines || [], { gstSplit, interState }));
  } else if (existing && body.interState !== undefined) {
    // Only the GST type changed: recompute the existing lines
    Object.assign(fields, computeInvoice(existing.lines.map((l) => l.toObject?.() || l), { gstSplit, interState }));
  }

  if (body.notes !== undefined) {
    if (!isString(body.notes) || body.notes.length > 1000) throw new HttpError(400, "The note is too long (1000 characters max)");
    fields.notes = body.notes.trim();
  }
  if (body.dueDate !== undefined) {
    if (body.dueDate === null || body.dueDate === "") fields.dueDate = undefined;
    else {
      const d = parseClinicDate(body.dueDate, clinic.timezone);
      if (!d) throw new HttpError(400, "Invalid due date");
      fields.dueDate = d;
    }
  }
  return fields;
}

// ---- Issuing ---------------------------------------------------------------------------------------------

// Turns a draft into a real invoice: takes the next number, freezes the clinic and patient details.
// The draft is claimed first (draft -> unpaid), so pressing "Issue" twice can never produce two numbers.
async function issueDraft(req, invoiceId) {
  const clinic = req.clinic;
  const now = new Date();

  const claimed = await Invoice.findOneAndUpdate(
    { _id: invoiceId, clinic: req.clinicId, status: "draft" },
    { $set: { status: "unpaid", issueDate: now } },
    { new: true }
  );
  if (!claimed) throw new HttpError(409, "This invoice has already been issued");

  try {
    const [patient, doctor] = await Promise.all([
      Patient.findOne({ _id: claimed.patient, clinic: req.clinicId }).select("name phone email"),
      claimed.doctor ? Doctor.findOne({ _id: claimed.doctor, clinic: req.clinicId }).select("name") : null,
    ]);
    const { number, seq, financialYear } = await nextInvoiceNumber(clinic, now);
    const dueDays = clinic.billing?.dueDays || 0;
    const set = {
      number,
      seq,
      financialYear,
      status: statusFor(claimed.total, claimed.amountPaid),
      dueDate: claimed.dueDate || (dueDays > 0 ? new Date(now.getTime() + dueDays * DAY_MS) : undefined),
      snapshot: {
        clinicName: clinic.name,
        clinicAddress: clinic.address,
        clinicPhone: clinic.phone,
        clinicEmail: clinic.email,
        taxName: clinic.billing?.taxName || "Tax",
        taxId: clinic.billing?.taxId,
        gstSplit: usesGstSplit(clinic),
        paymentInstructions: clinic.billing?.paymentInstructions,
        terms: clinic.billing?.terms,
        patientName: patient?.name,
        patientPhone: patient?.phone,
        patientEmail: patient?.email,
        doctorName: doctor ? formatDoctor(doctor.name) : undefined,
      },
    };
    return await Invoice.findOneAndUpdate({ _id: claimed._id }, { $set: set }, { new: true });
  } catch (err) {
    // Put it back as a draft so nothing is half-issued
    await Invoice.updateOne({ _id: claimed._id, number: { $exists: false } }, { $set: { status: "draft" }, $unset: { issueDate: 1 } }).catch(() => {});
    throw err;
  }
}

// ---- Endpoints -------------------------------------------------------------------------------------------

// GET /api/billing/invoices?status=&patient=&doctor=&from=&to=&q=
async function listInvoices(req, res) {
  try {
    const { status, patient, doctor, from, to, q } = req.query;
    const tz = req.clinic.timezone;
    const filter = { clinic: req.clinicId };

    if (status !== undefined) {
      if (status === "outstanding") filter.status = { $in: OPEN };
      else if (STATUSES.includes(status)) filter.status = status;
      else throw new HttpError(400, "Invalid status");
    }
    if (patient !== undefined) {
      if (!isObjectId(patient)) throw new HttpError(400, "Invalid patient");
      filter.patient = patient;
    }
    if (doctor !== undefined) {
      if (!isObjectId(doctor)) throw new HttpError(400, "Invalid doctor");
      filter.doctor = doctor;
    }
    if (from !== undefined || to !== undefined) {
      filter.issueDate = {};
      if (from !== undefined) {
        const r = dayRange(from, tz);
        if (!r) throw new HttpError(400, "Invalid 'from' date");
        filter.issueDate.$gte = r.start;
      }
      if (to !== undefined) {
        const r = dayRange(to, tz);
        if (!r) throw new HttpError(400, "Invalid 'to' date");
        filter.issueDate.$lte = r.end;
      }
    }
    if (q !== undefined) {
      if (!isString(q) || q.length > 60) throw new HttpError(400, "Invalid search");
      const text = q.trim();
      if (text) {
        const rx = new RegExp(escapeRegex(text), "i");
        const patients = await Patient.find({ clinic: req.clinicId, name: rx }).select("_id").limit(200);
        filter.$or = [{ number: rx }, { patient: { $in: patients.map((p) => p._id) } }];
      }
    }

    const paging = parsePaging(req.query, { defaultLimit: 25, maxLimit: 100 });
    const limit = paging.wanted ? paging.limit : Math.min(parseInt(req.query.limit, 10) || 200, 500);
    const [invoices, forTotals, matching] = await Promise.all([
      Invoice.find(filter)
        .select("-lines -taxBreakup -payToken")
        .populate("patient", "name phone")
        .populate("doctor", "name")
        .sort({ issueDate: -1, createdAt: -1 })
        .skip(paging.wanted ? paging.skip : 0)
        .limit(limit),
      Invoice.find(filter).select("total amountPaid status").limit(20000),
      paging.wanted ? Invoice.countDocuments(filter) : 0,
    ]);

    // Totals cover every matching invoice, not just the page shown; drafts and voided invoices are not money
    const counted = forTotals.filter((i) => i.status !== "draft" && i.status !== "void");
    const billed = counted.reduce((s, i) => s + i.total, 0);
    const paid = counted.reduce((s, i) => s + i.amountPaid, 0);

    res.json({
      // The pay token is a secret link: it is only ever shown on a single invoice, never in a list
      invoices: invoices.map((i) => {
        const { payToken, ...rest } = i.toObject?.() || i;
        return { ...rest, balance: i.total - i.amountPaid };
      }),
      summary: { count: counted.length, billed, paid, outstanding: billed - paid },
      ...(paging.wanted ? pageInfo(matching, paging) : {}),
    });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/billing/invoices/:id
async function getInvoice(req, res) {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, clinic: req.clinicId })
      .populate("patient", "name phone email")
      .populate("doctor", "name");
    if (!invoice) throw new HttpError(404, "Invoice not found");
    const payments = await Payment.find({ invoice: invoice._id, clinic: req.clinicId }).populate("recordedBy", "name").sort({ receivedAt: 1 });
    res.json({ ...present(invoice, req.clinic), payments });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/invoices  { patient, appointment?, doctor?, lines, notes?, dueDate?, interState?, issue? }
async function createInvoice(req, res) {
  try {
    const body = req.body || {};
    const fields = await buildFields(req, body);
    let invoice;
    try {
      invoice = await Invoice.create({ ...fields, clinic: req.clinicId, currency: req.clinic.currency, status: "draft", createdBy: req.user._id });
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, "This appointment already has an invoice");
      throw err;
    }
    audit(req, "create", "invoice", invoice._id, "Created a draft invoice");

    if (body.issue === true) {
      invoice = await issueDraft(req, invoice._id);
      audit(req, "update", "invoice", invoice._id, `Issued invoice ${invoice.number}`);
    }
    res.status(201).json(present(invoice, req.clinic));
  } catch (err) {
    handleError(res, err);
  }
}

// PUT /api/billing/invoices/:id  (drafts only; an issued invoice is a legal document and is never edited)
async function updateInvoice(req, res) {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!invoice) throw new HttpError(404, "Invoice not found");
    if (invoice.status !== "draft") throw new HttpError(409, "An issued invoice cannot be edited. Void it and create a new one.");

    const fields = await buildFields(req, req.body || {}, { existing: invoice });
    const updated = await Invoice.findOneAndUpdate({ _id: invoice._id, clinic: req.clinicId, status: "draft" }, { $set: fields }, { new: true, runValidators: true });
    if (!updated) throw new HttpError(409, "This invoice has already been issued");
    audit(req, "update", "invoice", invoice._id, "Edited a draft invoice");

    if ((req.body || {}).issue === true) {
      const issued = await issueDraft(req, invoice._id);
      audit(req, "update", "invoice", issued._id, `Issued invoice ${issued.number}`);
      return res.json(present(issued, req.clinic));
    }
    res.json(present(updated, req.clinic));
  } catch (err) {
    handleError(res, err);
  }
}

// DELETE /api/billing/invoices/:id  (drafts only; they have no number yet, so nothing is lost from the books)
async function deleteDraft(req, res) {
  try {
    const result = await Invoice.deleteOne({ _id: req.params.id, clinic: req.clinicId, status: "draft" });
    if (!result.deletedCount) throw new HttpError(409, "Only draft invoices can be deleted. Void an issued invoice instead.");
    audit(req, "delete", "invoice", req.params.id, "Deleted a draft invoice");
    res.json({ message: "Draft deleted" });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/invoices/:id/issue
async function issueInvoice(req, res) {
  try {
    const issued = await issueDraft(req, req.params.id);
    audit(req, "update", "invoice", issued._id, `Issued invoice ${issued.number}`);
    res.json(present(issued, req.clinic));
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/invoices/:id/void  { reason }  (admin)
async function voidInvoice(req, res) {
  try {
    const reason = isString(req.body?.reason) ? req.body.reason.trim() : "";
    if (!reason) throw new HttpError(400, "Please give a reason for voiding this invoice");
    if (reason.length > 300) throw new HttpError(400, "The reason is too long (300 characters max)");

    // Only an issued invoice with nothing paid can be voided; reverse payments first
    const invoice = await Invoice.findOneAndUpdate(
      { _id: req.params.id, clinic: req.clinicId, status: "unpaid", amountPaid: 0 },
      { $set: { status: "void", voidedAt: new Date(), voidReason: reason } },
      { new: true }
    );
    if (!invoice) {
      const existing = await Invoice.findOne({ _id: req.params.id, clinic: req.clinicId });
      if (!existing) throw new HttpError(404, "Invoice not found");
      if (existing.status === "draft") throw new HttpError(409, "A draft has no number yet. Delete it instead.");
      if (existing.status === "void") throw new HttpError(409, "This invoice is already void");
      throw new HttpError(409, "This invoice has payments. Reverse them first, then void it.");
    }
    audit(req, "update", "invoice", invoice._id, `Voided invoice ${invoice.number}`);
    res.json(present(invoice, req.clinic));
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/invoices/:id/payments  { amount, method, reference?, receivedAt?, note? }
async function addPayment(req, res) {
  try {
    const body = req.body || {};
    if (!METHODS.includes(body.method)) throw new HttpError(400, "Choose how the payment was made");
    for (const key of ["reference", "note"]) {
      if (body[key] !== undefined && (!isString(body[key]) || body[key].length > (key === "note" ? 300 : 100))) {
        throw new HttpError(400, `Invalid ${key}`);
      }
    }
    let receivedAt;
    if (body.receivedAt !== undefined && body.receivedAt !== null && body.receivedAt !== "") {
      receivedAt = parseClinicDate(body.receivedAt, req.clinic.timezone);
      if (!receivedAt) throw new HttpError(400, "Invalid payment date");
      if (receivedAt.getTime() > Date.now() + DAY_MS) throw new HttpError(400, "The payment date cannot be in the future");
    }

    const invoice = await Invoice.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!invoice) throw new HttpError(404, "Invoice not found");

    const result = await applyPayment({
      invoice,
      amount: body.amount,
      method: body.method,
      reference: body.reference,
      receivedAt,
      note: body.note,
      userId: req.user._id,
    });
    audit(req, "create", "payment", result.payment._id, `Recorded ${formatMinor(body.amount)} ${invoice.currency} (${body.method}) on invoice ${invoice.number}`);
    res.status(201).json({ payment: result.payment, invoice: present(result.invoice, req.clinic) });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/payments/:id/reverse  { reason }  (admin)
async function reverse(req, res) {
  try {
    const reason = isString(req.body?.reason) ? req.body.reason.trim() : "";
    if (!reason) throw new HttpError(400, "Please give a reason");
    if (reason.length > 300) throw new HttpError(400, "The reason is too long (300 characters max)");
    const { payment, invoice } = await reversePayment({ clinicId: req.clinicId, paymentId: req.params.id, reason });
    audit(req, "update", "payment", payment._id, `Reversed a ${formatMinor(payment.amount)} payment`);
    res.json({ payment, invoice: invoice ? present(invoice, req.clinic) : null });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/billing/invoices/:id/send   (emails the invoice link to the patient)
async function sendInvoice(req, res) {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, clinic: req.clinicId });
    if (!invoice) throw new HttpError(404, "Invoice not found");
    if (invoice.status === "draft" || invoice.status === "void") throw new HttpError(409, "Only issued invoices can be sent");

    const patient = await Patient.findOne({ _id: invoice.patient, clinic: req.clinicId });
    if (!patient) throw new HttpError(404, "Patient not found");

    const online = Boolean(req.clinic.billing?.onlinePayments?.enabled && req.clinic.billing?.onlinePayments?.keyId);
    const link = payLink(invoice);
    const m = compose("invoice", patient, {
      clinic: req.clinic.name,
      number: invoice.number,
      amount: `${invoice.currency} ${formatMinor(invoice.total)}`,
      balance: online && invoice.total - invoice.amountPaid > 0 ? 1 : 0,
    });
    // The link goes in as a real clickable link in the email (and on its own line in the plain text)
    const label = patient.language === "hi" ? "इनवॉइस देखें" : "View invoice";
    m.emailHtml = `<p>${escapeHtml(m.emailText)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(label)}</a></p>`;
    m.textMessage = `${m.textMessage} ${link}`;
    const result = await notifyPatient({ patient, type: "invoice", channel: "email", ...m });

    if (result.skipped) throw new HttpError(409, "This patient has opted out of messages. Print the invoice or share the link yourself.");
    if (!result.success) throw new HttpError(502, `The email could not be sent: ${result.error}`);

    await Invoice.updateOne({ _id: invoice._id }, { $set: { sentAt: new Date() } });
    audit(req, "update", "invoice", invoice._id, `Emailed invoice ${invoice.number}`);
    res.json({ message: "Invoice sent", sentTo: patient.email });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/billing/export/invoices.csv?from=&to=   (admin) the invoice register for the accountant
async function exportInvoices(req, res) {
  try {
    const tz = req.clinic.timezone;
    const filter = { clinic: req.clinicId, status: { $in: ["unpaid", "partial", "paid", "void"] } };
    const fromR = req.query.from ? dayRange(req.query.from, tz) : null;
    const toR = req.query.to ? dayRange(req.query.to, tz) : null;
    if ((req.query.from && !fromR) || (req.query.to && !toR)) throw new HttpError(400, "Invalid date range");
    if (fromR || toR) filter.issueDate = { ...(fromR && { $gte: fromR.start }), ...(toR && { $lte: toR.end }) };

    const invoices = await Invoice.find(filter).select("-payToken").sort({ issueDate: 1, seq: 1 }).limit(50001);
    if (invoices.length > 50000) throw new HttpError(400, "Too many invoices for one export. Choose a shorter date range.");

    const day = (d) => (d ? DateTime.fromJSDate(new Date(d), { zone: tz }).toISODate() : "");
    const money = (n) => formatMinor(n);
    const rows = invoices.map((i) => [
      i.number,
      day(i.issueDate),
      i.snapshot?.patientName,
      i.snapshot?.doctorName,
      i.status,
      i.currency,
      money(i.taxableTotal),
      money(i.cgstTotal),
      money(i.sgstTotal),
      money(i.igstTotal),
      money(i.taxTotal),
      money(i.total),
      money(i.status === "void" ? 0 : i.amountPaid),
      money(i.status === "void" ? 0 : i.total - i.amountPaid),
      i.voidReason || "",
    ]);
    const csv = toCsv(
      ["Invoice no", "Date", "Patient", "Doctor", "Status", "Currency", "Taxable value", "CGST", "SGST", "IGST", "Total tax", "Invoice total", "Paid", "Balance", "Void reason"],
      rows
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="invoices.csv"');
    audit(req, "view", "invoice", undefined, "Exported the invoice register");
    res.send(csv);
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = {
  listInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  deleteDraft,
  issueInvoice,
  voidInvoice,
  addPayment,
  reverse,
  sendInvoice,
  exportInvoices,
  present,
  usesGstSplit,
};
