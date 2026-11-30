// Money helpers. Every amount in the database and in the API is a WHOLE NUMBER in the smallest unit of the
// currency (paise for INR, cents for USD). Decimals are only produced for display, so totals never drift.

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100(n) {
  return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
}

function below1000(n) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? below100(rest) : ""].filter(Boolean).join(" ");
}

// Indian numbering: crore (10^7), lakh (10^5), thousand
function wholeNumberInWords(n) {
  if (n === 0) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${wholeNumberInWords(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

// "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only". Only INR is spelled out (invoices in India
// customarily carry it); other currencies return "" and the invoice simply omits the line.
function amountInWords(minor, currency) {
  if (currency !== "INR" || !Number.isInteger(minor) || minor < 0) return "";
  const rupees = Math.floor(minor / 100);
  const paise = minor % 100;
  let text = `Rupees ${wholeNumberInWords(rupees)}`;
  if (paise) text += ` and ${below100(paise)} Paise`;
  return `${text} Only`;
}

function isMinorAmount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 100000000000;
}

// "1234.5" -> "1,234.50" for emails and CSV (no currency symbol)
function formatMinor(minor) {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

module.exports = { amountInWords, isMinorAmount, formatMinor };
