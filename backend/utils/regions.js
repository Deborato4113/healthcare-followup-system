// Defaults offered when a clinic is created. Clinics can override every value in Settings.

const REGIONS = [
  { code: "IN", name: "India", timezone: "Asia/Kolkata", currency: "INR", callingCode: "+91" },
  { code: "US", name: "United States", timezone: "America/New_York", currency: "USD", callingCode: "+1" },
  { code: "GB", name: "United Kingdom", timezone: "Europe/London", currency: "GBP", callingCode: "+44" },
  { code: "AE", name: "United Arab Emirates", timezone: "Asia/Dubai", currency: "AED", callingCode: "+971" },
  { code: "SA", name: "Saudi Arabia", timezone: "Asia/Riyadh", currency: "SAR", callingCode: "+966" },
  { code: "SG", name: "Singapore", timezone: "Asia/Singapore", currency: "SGD", callingCode: "+65" },
  { code: "MY", name: "Malaysia", timezone: "Asia/Kuala_Lumpur", currency: "MYR", callingCode: "+60" },
  { code: "ID", name: "Indonesia", timezone: "Asia/Jakarta", currency: "IDR", callingCode: "+62" },
  { code: "PH", name: "Philippines", timezone: "Asia/Manila", currency: "PHP", callingCode: "+63" },
  { code: "AU", name: "Australia", timezone: "Australia/Sydney", currency: "AUD", callingCode: "+61" },
  { code: "CA", name: "Canada", timezone: "America/Toronto", currency: "CAD", callingCode: "+1" },
  { code: "DE", name: "Germany", timezone: "Europe/Berlin", currency: "EUR", callingCode: "+49" },
  { code: "FR", name: "France", timezone: "Europe/Paris", currency: "EUR", callingCode: "+33" },
  { code: "NP", name: "Nepal", timezone: "Asia/Kathmandu", currency: "NPR", callingCode: "+977" },
  { code: "BD", name: "Bangladesh", timezone: "Asia/Dhaka", currency: "BDT", callingCode: "+880" },
  { code: "LK", name: "Sri Lanka", timezone: "Asia/Colombo", currency: "LKR", callingCode: "+94" },
  { code: "PK", name: "Pakistan", timezone: "Asia/Karachi", currency: "PKR", callingCode: "+92" },
  { code: "ZA", name: "South Africa", timezone: "Africa/Johannesburg", currency: "ZAR", callingCode: "+27" },
  { code: "NG", name: "Nigeria", timezone: "Africa/Lagos", currency: "NGN", callingCode: "+234" },
  { code: "KE", name: "Kenya", timezone: "Africa/Nairobi", currency: "KES", callingCode: "+254" },
];

function regionFor(code) {
  return REGIONS.find((r) => r.code === String(code || "").toUpperCase()) || null;
}

module.exports = { REGIONS, regionFor };
