// Money in this app is always a whole number of the smallest unit (paise / cents).
// These helpers convert between what people type ("1,250.50") and that number (125050).

// "500", "500.5", "1,250.50" -> 50000, 50050, 125050. Returns null for anything that is not a valid amount.
export function toMinor(input) {
  const s = String(input ?? "").replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const minor = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(minor) ? minor : null;
}

// 50050 -> "500.50" (for inputs)
export function toInput(minor) {
  const m = Number(minor) || 0;
  return `${Math.floor(m / 100)}.${String(m % 100).padStart(2, "0")}`;
}

// Same arithmetic as the server (utils/billing.js), used only for the live preview while typing.
// The server always recalculates, so what is saved can never depend on this.
export function previewInvoice(lines, { gstSplit = false, interState = false } = {}) {
  let gross = 0;
  let discount = 0;
  let taxable = 0;
  let tax = 0;
  const byRate = new Map();

  const rows = lines.map((l) => {
    const g = l.quantity * l.unitPrice;
    const d = Math.min(l.discount, g);
    const t = g - d;
    const x = Math.round((t * Math.round(l.taxRate * 100)) / 10000);
    gross += g;
    discount += d;
    taxable += t;
    tax += x;
    const row = byRate.get(l.taxRate) || { rate: l.taxRate, taxable: 0, tax: 0 };
    row.taxable += t;
    row.tax += x;
    byRate.set(l.taxRate, row);
    return { taxable: t, tax: x, total: t + x };
  });

  const breakup = [...byRate.values()].sort((a, b) => a.rate - b.rate);
  return { rows, gross, discount, taxable, tax, total: taxable + tax, breakup, split: gstSplit ? (interState ? "igst" : "cgst-sgst") : null };
}
