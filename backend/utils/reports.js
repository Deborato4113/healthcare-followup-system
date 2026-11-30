// Revenue report calculations. The controller loads the invoices and payments of a date range and these
// pure functions turn them into totals, so the arithmetic can be tested without a database.
// All amounts are whole numbers in the smallest currency unit.

const { DateTime } = require("luxon");

const DAY_BUCKET_MAX_DAYS = 92; // longer ranges are shown month by month

function ymd(date, tz) {
  return DateTime.fromJSDate(new Date(date), { zone: tz }).toISODate();
}

function bump(map, key, init, apply) {
  const row = map.get(key) || init();
  apply(row);
  map.set(key, row);
}

/**
 * @param {Object} p
 * @param {Array} p.invoices - invoices ISSUED in the range (status unpaid/partial/paid)
 * @param {Array} p.payments - payments RECEIVED in the range (status received)
 * @param {Array} p.open - every invoice that still has a balance (status unpaid/partial), any date
 * @param {number} p.voidedCount - invoices voided in the range
 * @param {string} p.from - "YYYY-MM-DD" clinic date
 * @param {string} p.to
 * @param {string} p.tz
 * @param {Date} [p.now]
 */
function buildRevenueReport({ invoices, payments, open, voidedCount = 0, from, to, tz, now = new Date() }) {
  const billed = invoices.reduce((s, i) => s + i.total, 0);
  const collected = payments.reduce((s, p) => s + p.amount, 0);

  // ---- Over time: daily for short ranges, monthly for long ones
  const start = DateTime.fromISO(from, { zone: tz });
  const end = DateTime.fromISO(to, { zone: tz });
  const days = Math.round(end.diff(start, "days").days) + 1;
  const monthly = days > DAY_BUCKET_MAX_DAYS;
  const keyOf = (date) => (monthly ? ymd(date, tz).slice(0, 7) : ymd(date, tz));

  const series = new Map();
  for (let d = start; d <= end; d = monthly ? d.plus({ months: 1 }).startOf("month") : d.plus({ days: 1 })) {
    series.set(monthly ? d.toISODate().slice(0, 7) : d.toISODate(), { date: monthly ? d.toISODate().slice(0, 7) : d.toISODate(), billed: 0, collected: 0 });
  }
  for (const i of invoices) {
    const row = series.get(keyOf(i.issueDate));
    if (row) row.billed += i.total;
  }
  for (const p of payments) {
    const row = series.get(keyOf(p.receivedAt));
    if (row) row.collected += p.amount;
  }

  // ---- By doctor (from the invoice, so a doctor's name stays right even if the account is later removed)
  const doctors = new Map();
  for (const i of invoices) {
    const name = i.snapshot?.doctorName || "Not assigned";
    bump(doctors, name, () => ({ doctor: name, invoices: 0, billed: 0 }), (r) => {
      r.invoices += 1;
      r.billed += i.total;
    });
  }

  // ---- By payment method
  const methods = new Map();
  for (const p of payments) {
    bump(methods, p.method, () => ({ method: p.method, payments: 0, amount: 0 }), (r) => {
      r.payments += 1;
      r.amount += p.amount;
    });
  }

  // ---- By service / item (before tax, after discount)
  const services = new Map();
  for (const i of invoices) {
    for (const l of i.lines || []) {
      bump(services, l.description, () => ({ description: l.description, quantity: 0, amount: 0 }), (r) => {
        r.quantity += l.quantity;
        r.amount += l.taxable;
      });
    }
  }

  // ---- Tax summary by rate
  const taxes = new Map();
  for (const i of invoices) {
    for (const b of i.taxBreakup || []) {
      bump(taxes, b.rate, () => ({ rate: b.rate, taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 }), (r) => {
        r.taxable += b.taxable;
        r.tax += b.tax;
        r.cgst += b.cgst || 0;
        r.sgst += b.sgst || 0;
        r.igst += b.igst || 0;
      });
    }
  }
  const taxRows = [...taxes.values()].sort((a, b) => a.rate - b.rate);

  // ---- Money still to collect (as of now), aged from the invoice date
  const aging = { current: 0, d31to60: 0, d61to90: 0, over90: 0 };
  let outstanding = 0;
  let overdue = 0;
  for (const i of open) {
    const balance = i.total - i.amountPaid;
    outstanding += balance;
    const age = Math.floor((now.getTime() - new Date(i.issueDate).getTime()) / 86400000);
    if (age <= 30) aging.current += balance;
    else if (age <= 60) aging.d31to60 += balance;
    else if (age <= 90) aging.d61to90 += balance;
    else aging.over90 += balance;
    if (i.dueDate && new Date(i.dueDate) < now) overdue += balance;
  }
  const topOutstanding = [...open]
    .map((i) => ({ _id: i._id, number: i.number, patientName: i.snapshot?.patientName, issueDate: i.issueDate, balance: i.total - i.amountPaid }))
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 10);

  const byAmount = (key) => (a, b) => b[key] - a[key];
  return {
    from,
    to,
    bucket: monthly ? "month" : "day",
    totals: {
      billed,
      taxable: invoices.reduce((s, i) => s + i.taxableTotal, 0),
      tax: invoices.reduce((s, i) => s + i.taxTotal, 0),
      discounts: invoices.reduce((s, i) => s + i.discountTotal, 0),
      collected,
      invoices: invoices.length,
      payments: payments.length,
      voided: voidedCount,
      outstanding,
      overdue,
    },
    series: [...series.values()],
    byDoctor: [...doctors.values()].sort(byAmount("billed")),
    byMethod: [...methods.values()].sort(byAmount("amount")),
    byService: [...services.values()].sort(byAmount("amount")).slice(0, 20),
    taxSummary: {
      rows: taxRows,
      totals: taxRows.reduce(
        (t, r) => ({ taxable: t.taxable + r.taxable, tax: t.tax + r.tax, cgst: t.cgst + r.cgst, sgst: t.sgst + r.sgst, igst: t.igst + r.igst }),
        { taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 }
      ),
    },
    aging,
    topOutstanding,
  };
}

module.exports = { buildRevenueReport, DAY_BUCKET_MAX_DAYS };
