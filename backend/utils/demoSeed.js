// Builds (or rebuilds) the demo clinic's sample data. Everything here is made up: the people, phone numbers
// (+91 9000000xxx) and addresses (@demo.invalid) do not belong to anyone, and nothing sent to them leaves the server.
// Times are relative to "now" so Today always looks alive: past slots are done, the current one is waiting, later ones are booked.
const mongoose = require("mongoose");
const { DateTime } = require("luxon");

const Clinic = require("../models/Clinic");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Visit = require("../models/Visit");
const Service = require("../models/Service");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Waitlist = require("../models/Waitlist");
const Feedback = require("../models/Feedback");
const MessageLog = require("../models/MessageLog");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const Job = require("../models/Job");
const Counter = require("../models/Counter");
const { computeInvoice, statusFor, financialYear, formatInvoiceNumber } = require("./billing");

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const id = () => String(new mongoose.Types.ObjectId());

// A small fixed-seed random generator so the history looks varied but is the same every time
function rng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SERVICES = [
  { key: "consult", name: "Consultation", price: 50000, taxRate: 0, code: "999311" },
  { key: "followup", name: "Follow-up consultation", price: 30000, taxRate: 0, code: "999311" },
  { key: "dressing", name: "Dressing & minor procedure", price: 25000, taxRate: 0, code: "999312" },
  { key: "cbc", name: "Blood test (CBC)", price: 45000, taxRate: 5, code: "999316" },
  { key: "vaccine", name: "Vaccination", price: 80000, taxRate: 12, code: "999314" },
  { key: "checkup", name: "Health check-up package", price: 150000, taxRate: 18, code: "999315" },
];

// who: 0 = general physician (Dr. Rohan), 1 = paediatrician (Dr. Sana). `held` patients have no future visit, so they show up under "Follow-ups due".
const PATIENTS = [
  { name: "Aarav Sharma", who: 1, gender: "male", age: 4, blood: "O+", channel: "whatsapp", lang: "hi", allergies: ["Peanuts"] },
  { name: "Ananya Reddy", who: 0, gender: "female", age: 29, blood: "B+", channel: "whatsapp", lang: "en" },
  { name: "Vikram Singh", who: 0, gender: "male", age: 52, blood: "A+", channel: "sms", lang: "hi", meds: ["Amlodipine 5 mg"], note: "Hypertension, on regular medication." },
  { name: "Fatima Begum", who: 0, gender: "female", age: 61, blood: "AB+", channel: "whatsapp", lang: "hi", held: true, meds: ["Metformin 500 mg"], note: "Type 2 diabetes: sugar check every 3 months." },
  { name: "Rahul Verma", who: 0, gender: "male", age: 35, blood: "O-", channel: "email", lang: "en" },
  { name: "Sneha Patil", who: 0, gender: "female", age: 27, blood: "A-", channel: "whatsapp", lang: "en", allergies: ["Penicillin"] },
  { name: "Imran Qureshi", who: 0, gender: "male", age: 44, blood: "B+", channel: "sms", lang: "en" },
  { name: "Lakshmi Narayanan", who: 0, gender: "female", age: 68, blood: "O+", channel: "whatsapp", lang: "en", held: true, meds: ["Atorvastatin 10 mg"] },
  { name: "Kavita Joshi", who: 0, gender: "female", age: 39, blood: "B-", channel: "email", lang: "en" },
  { name: "Arjun Nair", who: 0, gender: "male", age: 31, blood: "A+", channel: "whatsapp", lang: "en" },
  { name: "Pooja Desai", who: 0, gender: "female", age: 33, blood: "O+", channel: "email", lang: "en", optOut: true },
  { name: "Mohan Das", who: 0, gender: "male", age: 57, blood: "AB-", channel: "sms", lang: "hi", held: true },
  { name: "Tanvi Gupta", who: 1, gender: "female", age: 7, blood: "B+", channel: "whatsapp", lang: "en" },
  { name: "Yusuf Ali", who: 1, gender: "male", age: 2, blood: "A+", channel: "whatsapp", lang: "hi" },
];

// Today's schedule: [clock time, patient index, reason, special]
const TODAY = [
  ["09:00", 1, "Fever and sore throat"],
  ["09:30", 2, "Blood pressure review"],
  ["10:00", 12, "Vaccination (booster)"],
  ["10:30", 4, "Dressing change"],
  ["11:00", 0, "Cold and fever", "recent"],
  ["11:30", 5, "General check-up"],
  ["12:00", 6, "Lab results review", "no-show"],
  ["12:30", 13, "Growth check"],
  ["14:00", 8, "Back pain"],
  ["15:00", 9, "Follow-up visit"],
  ["15:30", 10, "Skin rash", "cancelled"],
  ["16:00", 1, "Prescription renewal"],
  ["16:30", 5, "Health check-up package"],
];
// Later days: [days ahead, clock time, patient index, reason]
const AHEAD = [
  [1, "09:30", 4, "Review of test results"], [1, "10:00", 2, "Blood pressure check"], [1, "10:30", 12, "Vaccination"], [1, "11:30", 8, "Follow-up"], [1, "14:30", 9, "Fever"], [1, "16:00", 13, "Cough and cold"],
  [2, "09:00", 5, "General check-up"], [2, "10:00", 6, "Knee pain"], [2, "11:00", 0, "Vaccination"], [2, "15:00", 1, "Skin allergy"],
  [3, "10:30", 2, "Medicine review"], [3, "12:00", 8, "Follow-up"], [3, "16:00", 13, "Growth check"],
  [5, "09:30", 9, "Check-up"], [5, "11:00", 4, "Dressing"], [5, "14:00", 12, "Fever"],
];
const REASONS = ["Fever and cough", "General check-up", "Follow-up visit", "Stomach ache", "Headache", "Skin rash", "Blood pressure check", "Cold and fever", "Joint pain", "Vaccination", "Dressing change", "Lab results review"];
const DIAGNOSES = [
  ["Viral fever", [["Paracetamol", "500 mg", "Three times a day", "3 days", "After food"]], "Rest and plenty of fluids."],
  ["Upper respiratory infection", [["Cetirizine", "10 mg", "Once at night", "5 days", ""], ["Steam inhalation", "", "Twice a day", "3 days", ""]], "Avoid cold drinks. Return if fever lasts beyond 3 days."],
  ["Acid reflux", [["Pantoprazole", "40 mg", "Once before breakfast", "14 days", "Empty stomach"]], "Smaller, lighter meals. Avoid spicy food."],
  ["Hypertension, controlled", [["Amlodipine", "5 mg", "Once a day", "30 days", ""]], "Low-salt diet. Check blood pressure weekly."],
  ["Tension headache", [["Paracetamol", "650 mg", "When needed", "5 days", "Maximum 3 a day"]], "Regular sleep. Screen breaks."],
  ["Seasonal allergy", [["Levocetirizine", "5 mg", "Once at night", "7 days", ""]], "Avoid dust. Keep windows closed in the morning."],
  ["Healthy: routine check", [], "No treatment needed. Annual check-up advised."],
];
const COMMENTS = [
  [5, "Very patient and explained everything clearly."], [5, "Reminder message was a great help. Short waiting time."], [4, "Good experience overall."],
  [5, "The doctor listened carefully."], [4, "Quick and smooth booking."], [3, "Waited longer than I expected."], [2, "Had to wait almost an hour."], [5, ""], [4, ""], [5, ""],
];
const AUDIT = [
  ["login", "auth", "Signed in"], ["create", "patient", "Added a patient"], ["create", "appointment", "Booked an appointment"],
  ["update", "appointment", "Marked arrived"], ["create", "invoice", "Created a draft invoice"], ["update", "invoice", "Issued an invoice"],
  ["create", "payment", "Recorded a payment"], ["update", "clinic", "Updated clinic settings"],
];

const atClock = (day, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return day.set({ hour: h, minute: m, second: 0, millisecond: 0 }).toJSDate();
};

// Wipes the demo clinic's data and builds it again. `accounts` come from ensureDemoAccounts().
async function seedDemo(clinic) {
  const { ensureDemoAccounts } = require("./demo");
  const cid = clinic._id;
  const scope = { clinic: cid };
  const now = new Date();
  const zone = "Asia/Kolkata";
  const today = DateTime.fromJSDate(now, { zone }).startOf("day");
  const random = rng(20260101);
  const pick = (list) => list[Math.floor(random() * list.length)];

  // ---- wipe
  for (const M of [Appointment, Patient, Visit, Invoice, Payment, Service, Waitlist, Feedback, MessageLog, Notification, AuditLog, Job]) {
    await M.deleteMany(scope);
  }
  await Counter.deleteMany({ _id: new RegExp(`^invoice:${cid}:`) });

  const accounts = await ensureDemoAccounts(clinic);
  await Doctor.deleteMany({ clinic: cid, _id: { $nin: Object.values(accounts).map((d) => d._id) } });
  const docs = [accounts.doctor, accounts.sana]; // who: 0 / 1

  // ---- clinic settings (back to the sample values)
  await Clinic.updateOne(
    { _id: cid },
    {
      $set: {
        name: "Sunrise Family Clinic (Demo)",
        phone: "+91 90000 00000",
        email: "hello@demo.invalid",
        address: "12 Lake View Road, Bengaluru 560001 (sample address)",
        country: "IN",
        timezone: zone,
        currency: "INR",
        defaultCountryCode: "+91",
        slug: "demo",
        "publicBooking.enabled": true,
        "publicBooking.maxDaysAhead": 30,
        "publicBooking.minNoticeHours": 1,
        "publicBooking.notice": "This is a demo clinic. Bookings made here are not real and no message is sent.",
        "settings.defaultLanguage": "en",
        "settings.feedbackEnabled": true,
        "settings.feedbackHoursAfter": 2,
        "settings.reminderHoursBefore": 24,
        "settings.followUpDaysAfter": 3,
        "settings.slotMinutes": 30,
        "settings.noShowGraceHours": 3,
        "settings.workingHours": [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, start: "09:00", end: "18:00" })),
        "billing.taxName": "GST",
        "billing.taxId": "00DEMO0000D0Z0 (sample)",
        "billing.gstSplit": true,
        "billing.invoicePrefix": "INV",
        "billing.dueDays": 7,
        "billing.paymentInstructions": "UPI: demo@upi (sample, not a real account)",
        "billing.terms": "Sample invoice from a demo clinic.",
        demoSeededAt: now,
      },
      $unset: { "billing.onlinePayments": 1, "billing.defaultService": 1 },
    }
  );
  const fresh = (await Clinic.findById(cid)) || clinic;

  // ---- services
  const services = {};
  for (const s of await Service.insertMany(SERVICES.map(({ key, ...rest }) => ({ ...rest, clinic: cid, active: true })))) {
    services[SERVICES.find((x) => x.name === s.name).key] = s;
  }
  await Clinic.updateOne({ _id: cid }, { $set: { "billing.defaultService": services.consult._id } });

  // ---- patients
  const patients = await Patient.insertMany(
    PATIENTS.map((p, i) => ({
      clinic: cid,
      name: p.name,
      phone: `+9190000000${String(i + 1).padStart(2, "0")}`,
      email: `${p.name.toLowerCase().replace(/[^a-z]+/g, ".")}@demo.invalid`,
      dob: new Date(now.getTime() - p.age * 365.25 * DAY),
      gender: p.gender,
      bloodGroup: p.blood,
      allergies: p.allergies || [],
      currentMedications: p.meds || [],
      notes: p.note,
      preferredChannel: p.channel,
      language: p.lang,
      messagingOptOut: Boolean(p.optOut),
      optedOutAt: p.optOut ? new Date(now.getTime() - 20 * DAY) : undefined,
      optedOutVia: p.optOut ? "whatsapp" : undefined,
      consentGivenAt: new Date(now.getTime() - 60 * DAY),
      createdAt: new Date(now.getTime() - (20 + i * 9) * DAY),
    }))
  );

  const appointments = [];
  const visits = [];
  const messages = [];
  const reminderText = (p, when) => `Hi ${p.name.split(" ")[0]}, a reminder of your appointment at ${when} at Sunrise Family Clinic.`;

  // ---- today and the days ahead
  const addAppointment = (when, patientIdx, reason, state) => {
    const p = patients[patientIdx];
    const a = {
      _id: id(), clinic: cid, patient: p._id, doctor: docs[PATIENTS[patientIdx].who]._id, scheduledAt: when, durationMinutes: 30,
      reason, status: "scheduled", source: random() < 0.25 ? "public" : "staff", createdAt: new Date(when.getTime() - 3 * DAY),
    };
    const t = when.getTime();
    if (state === "cancelled") {
      Object.assign(a, { status: "cancelled", cancelReason: "Patient could not come", confirmationResponse: "cancelled" });
    } else if (state === "no-show" && t < now.getTime() - 30 * MIN) {
      a.status = "no-show";
      a.reminder24hSentAt = new Date(t - DAY);
    } else if (t < now.getTime() - 45 * MIN) {
      Object.assign(a, { status: "completed", arrivedAt: new Date(t - 5 * MIN), completedAt: new Date(t + 25 * MIN), confirmationResponse: "confirmed", reminder24hSentAt: new Date(t - DAY) });
    } else if (t <= now.getTime() + 15 * MIN) {
      Object.assign(a, { status: "confirmed", arrivedAt: new Date(Math.min(t - 5 * MIN, now.getTime() - 4 * MIN)), confirmationResponse: "confirmed", reminder24hSentAt: new Date(t - DAY) });
    } else if (state === "confirmed" || t - now.getTime() < 20 * 3600 * 1000) {
      Object.assign(a, { status: "confirmed", confirmationResponse: "confirmed", reminder24hSentAt: t - now.getTime() < DAY ? new Date(now.getTime() - 3 * 3600 * 1000) : null });
    }
    appointments.push(a);
    if (a.reminder24hSentAt) {
      messages.push({ clinic: cid, patient: p._id, appointment: a._id, type: "reminder_24h", channel: p.preferredChannel, status: random() < 0.6 ? "read" : "delivered", content: reminderText(p, DateTime.fromJSDate(when, { zone }).toFormat("h:mm a")), providerResponse: { demo: true }, createdAt: a.reminder24hSentAt });
    }
    return a;
  };
  for (const [clock, idx, reason, special] of TODAY) addAppointment(atClock(today, clock), idx, reason, special);
  // Whatever the time of day (the clinic's hours, or a visitor in another timezone at night), Today must look alive:
  // if nobody is waiting or still to come, walk-ins are added around the present moment.
  const upcoming = appointments.filter((a) => a.status === "scheduled" || (a.status === "confirmed" && !a.arrivedAt)).length;
  const waiting = appointments.filter((a) => a.status === "confirmed" && a.arrivedAt).length;
  const at = (min) => new Date(Math.round((now.getTime() + min * MIN) / (5 * MIN)) * 5 * MIN);
  if (!waiting) addAppointment(at(-12), 6, "Walk-in: dressing", "walkin");
  if (upcoming < 3) {
    addAppointment(at(25), 9, "Walk-in: fever", "walkin");
    addAppointment(at(55), 13, "Walk-in: cough", "walkin");
  }
  for (const [ahead, clock, idx, reason] of AHEAD) addAppointment(atClock(today.plus({ days: ahead }), clock), idx, reason, ahead === 1 ? "confirmed" : undefined);

  // ---- history: the last four weeks, 3 visits a day
  // (the follow-up patients keep no recent visit, so their follow-up stays the newest thing on record)
  const free = PATIENTS.map((_, i) => i).filter((i) => !PATIENTS[i].held);
  for (let back = 1; back <= 28; back += 1) {
    const day = today.minus({ days: back });
    for (const clock of ["09:30", "11:00", "15:00"]) {
      if (random() < 0.12) continue;
      const idx = pick(free);
      const roll = random();
      const a = addAppointment(atClock(day, clock), idx, pick(REASONS), roll < 0.06 ? "no-show" : roll < 0.12 ? "cancelled" : undefined);
      if (a.status === "scheduled") a.status = "completed";
    }
  }

  // ---- visits for every completed appointment (the record the doctor wrote)
  for (const a of appointments) {
    if (a.status !== "completed") continue;
    const [diagnosis, rx, advice] = pick(DIAGNOSES);
    const age = PATIENTS[patients.findIndex((p) => String(p._id) === String(a.patient))].age;
    visits.push({
      _id: id(), clinic: cid, patient: a.patient, doctor: a.doctor, appointment: a._id, visitDate: a.scheduledAt,
      vitals: { bpSystolic: 108 + Math.round(random() * 30), bpDiastolic: 68 + Math.round(random() * 18), pulse: 66 + Math.round(random() * 24), temperatureC: Math.round((36.4 + random() * 1.8) * 10) / 10, spo2: 96 + Math.round(random() * 3), weightKg: age < 15 ? 12 + age * 2 : 55 + Math.round(random() * 25) },
      complaint: a.reason, diagnosis, advice,
      prescriptions: rx.map(([drug, dose, frequency, duration, instructions]) => ({ drug, dose, frequency, duration, instructions })),
      createdAt: a.completedAt,
    });
  }
  // Follow-ups the doctors asked for: two overdue, one due today (these patients have nothing booked ahead)
  const heldPatients = patients.filter((_, i) => PATIENTS[i].held);
  [[2, "Sugar and blood pressure re-check"], [5, "Review after the course of medicines"], [0, "Routine follow-up"]].forEach(([daysAgo, why], n) => {
    const p = heldPatients[n];
    const when = atClock(today.minus({ days: daysAgo + 7 }), "10:00");
    const a = { _id: id(), clinic: cid, patient: p._id, doctor: docs[0]._id, scheduledAt: when, durationMinutes: 30, reason: "Check-up", status: "completed", arrivedAt: when, completedAt: new Date(when.getTime() + 25 * MIN), confirmationResponse: "confirmed", source: "staff", followUpSentAt: new Date(when.getTime() + 3 * DAY) };
    appointments.push(a);
    visits.push({ _id: id(), clinic: cid, patient: p._id, doctor: docs[0]._id, appointment: a._id, visitDate: when, complaint: "Check-up", diagnosis: "Stable", advice: why, followUpDate: atClock(today.minus({ days: daysAgo }), "10:00"), prescriptions: [], createdAt: a.completedAt });
    messages.push({ clinic: cid, patient: p._id, appointment: a._id, type: "followup", channel: p.preferredChannel, status: "delivered", content: `Hi ${p.name.split(" ")[0]}, ${why.toLowerCase()} is due. Reply to book.`, providerResponse: { demo: true }, createdAt: a.followUpSentAt });
  });

  // ---- bills: most visits are billed; recent ones are more often still unpaid
  const invoices = [];
  const payments = [];
  const seqByYear = {};
  const completed = appointments.filter((a) => a.status === "completed").sort((x, y) => x.scheduledAt - y.scheduledAt);
  for (const a of completed) {
    if (random() < 0.3) continue;
    const patientIdx = patients.findIndex((p) => String(p._id) === String(a.patient));
    const p = patients[patientIdx];
    const doctor = docs[PATIENTS[patientIdx].who];
    const lines = [{ service: services.consult._id, description: services.consult.name, code: services.consult.code, quantity: 1, unitPrice: services.consult.price, taxRate: 0 }];
    const extra = random();
    const add = (s) => lines.push({ service: s._id, description: s.name, code: s.code, quantity: 1, unitPrice: s.price, taxRate: s.taxRate });
    if (extra < 0.18) add(services.cbc);
    else if (extra < 0.3) add(services.dressing);
    else if (extra < 0.38) add(services.vaccine);
    else if (extra < 0.43) add(services.checkup);
    const computed = computeInvoice(lines, { gstSplit: true });
    const ageDays = (now.getTime() - a.scheduledAt.getTime()) / DAY;
    const r = random();
    const paid = ageDays < 1 ? (r < 0.6 ? 0 : computed.total) : ageDays < 8 ? (r < 0.25 ? 0 : r < 0.35 ? Math.round(computed.total / 2 / 100) * 100 : computed.total) : r < 0.06 ? 0 : r < 0.12 ? Math.round(computed.total / 2 / 100) * 100 : computed.total;
    const issued = a.completedAt;
    const fy = financialYear(issued, zone, "IN");
    seqByYear[fy.label] = (seqByYear[fy.label] || 0) + 1;
    const invoiceId = id();
    invoices.push({
      _id: invoiceId, clinic: cid, patient: p._id, doctor: doctor._id, appointment: a._id, number: formatInvoiceNumber("INV", fy, seqByYear[fy.label]), financialYear: fy.label, seq: seqByYear[fy.label],
      status: statusFor(computed.total, paid), issueDate: issued, dueDate: new Date(issued.getTime() + 7 * DAY), currency: "INR", interState: false, ...computed, amountPaid: paid, sentAt: issued,
      snapshot: { clinicName: fresh.name, clinicAddress: fresh.address, clinicPhone: fresh.phone, clinicEmail: fresh.email, taxName: "GST", taxId: fresh.billing?.taxId, gstSplit: true, paymentInstructions: fresh.billing?.paymentInstructions, terms: fresh.billing?.terms, patientName: p.name, patientPhone: p.phone, patientEmail: p.email, doctorName: doctor.name },
      createdBy: accounts.receptionist._id, createdAt: issued,
    });
    if (paid > 0) {
      payments.push({ clinic: cid, invoice: invoiceId, patient: p._id, amount: paid, currency: "INR", method: pick(["upi", "upi", "cash", "card"]), reference: random() < 0.5 ? `DEMO${Math.floor(100000 + random() * 899999)}` : undefined, receivedAt: new Date(issued.getTime() + 10 * MIN), recordedBy: accounts.receptionist._id, status: "received" });
    }
    if (random() < 0.5) messages.push({ clinic: cid, patient: p._id, appointment: a._id, type: "invoice", channel: "email", status: "delivered", content: `Invoice ${invoices[invoices.length - 1].number}`, providerResponse: { demo: true }, createdAt: issued });
  }
  await Invoice.insertMany(invoices);
  await Payment.insertMany(payments);
  for (const [label, seq] of Object.entries(seqByYear)) await Counter.findOneAndUpdate({ _id: `invoice:${cid}:${label}` }, { $set: { seq } }, { upsert: true, new: true });

  // ---- feedback on about a third of the completed visits
  const feedback = [];
  completed.filter((a) => a.scheduledAt < now).forEach((a, n) => {
    if (n % 3 !== 0) return;
    const [rating, comment] = COMMENTS[(n / 3) % COMMENTS.length | 0];
    feedback.push({ clinic: cid, appointment: a._id, patient: a.patient, doctor: a.doctor, rating, comment: comment || undefined, createdAt: new Date(a.completedAt.getTime() + 3 * 3600 * 1000) });
    a.feedbackSentAt = new Date(a.completedAt.getTime() + 2 * 3600 * 1000);
  });

  await Appointment.insertMany(appointments);
  await Visit.insertMany(visits);
  await Feedback.insertMany(feedback);
  await MessageLog.insertMany(messages);

  // ---- waiting list, inbox and activity
  const ymd = (days) => today.plus({ days }).toFormat("yyyy-MM-dd");
  await Waitlist.insertMany([
    { clinic: cid, patient: patients[7]._id, doctor: docs[0]._id, fromDate: ymd(1), toDate: ymd(4), note: "Prefers mornings", source: "staff", status: "waiting" },
    { clinic: cid, patient: patients[11]._id, doctor: null, fromDate: ymd(0), toDate: ymd(3), note: "Any doctor, any time", source: "public", status: "waiting" },
  ]);
  const ago = (min) => new Date(now.getTime() - min * MIN);
  await Notification.insertMany([
    { clinic: cid, type: "booking", title: "New online booking: Ananya Reddy", body: "Booked through the booking page.", link: "/appointments", roles: ["admin", "receptionist"], createdAt: ago(25) },
    { clinic: cid, type: "patient_reply", title: "Fatima Begum replied", body: "Can I come in the afternoon instead?", link: `/patients/${patients[3]._id}`, roles: ["admin", "receptionist"], createdAt: ago(70) },
    { clinic: cid, type: "payment", title: "Payment received", body: "₹500 by UPI.", link: "/billing", roles: ["admin", "receptionist", "accountant"], createdAt: ago(130) },
    { clinic: cid, type: "feedback", title: "New feedback: 5 stars", body: "Very patient and explained everything clearly.", link: "/analytics", roles: ["admin", "doctor"], createdAt: ago(300) },
  ]);
  await AuditLog.insertMany(
    AUDIT.map(([action, entity, summary], n) => ({ clinic: cid, user: accounts.receptionist._id, userName: accounts.receptionist.name, userRole: "receptionist", action, entity, summary, ip: "203.0.113.10", createdAt: ago(20 + n * 35) }))
  );

  return { patients: patients.length, appointments: appointments.length, visits: visits.length, invoices: invoices.length };
}

module.exports = { seedDemo };
