// End-to-end check against a RUNNING server and a real (empty) MongoDB. Used by the CI workflow.
//   BASE_URL=http://localhost:5000 node scripts/smoke.js
// It creates a clinic, so never point it at a database with real data.
const BASE = (process.env.BASE_URL || "http://localhost:5000").replace(/\/+$/, "");

async function call(path, { method = "GET", token, body } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function expect(cond, message) {
  if (!cond) throw new Error(`FAILED: ${message}`);
  console.log(`ok - ${message}`);
}

(async () => {
  expect((await call("/health")).status === 200, "server is up");

  const reg = await call("/auth/register", {
    method: "POST",
    body: { clinicName: "Smoke Test Clinic", name: "Smoke Admin", email: "smoke@example.com", password: "smoke-test-password", country: "IN" },
  });
  expect(reg.status === 201 && reg.data.token, `clinic and admin created (${reg.status} ${reg.data?.message || ""})`);
  const token = reg.data.token;

  const login = await call("/auth/login", { method: "POST", body: { email: "smoke@example.com", password: "smoke-test-password" } });
  expect(login.status === 200 && login.data.token, "sign in works");
  expect((await call("/auth/me", { token })).data.clinic.timezone === "Asia/Kolkata", "clinic defaults for India");

  const p = await call("/patients", { method: "POST", token, body: { name: "Asha Rao", phone: "9876543210", email: "asha@example.com" } });
  expect(p.status === 201 && p.data.phone === "+919876543210", "patient saved with the country code");
  expect((await call("/patients", { method: "POST", token, body: { name: "Copy", phone: "+919876543210", email: "c@example.com" } })).status === 409, "duplicate phone refused (unique index)");

  const csv = "Name,Phone,Email\nRavi,9876543211,ravi@example.com\nAsha again,9876543210,a2@example.com\n";
  const imp = await call("/import/patients", { method: "POST", token, body: { csv, dryRun: false } });
  expect(imp.status === 201 && imp.data.imported === 1 && imp.data.duplicates === 1, "CSV import saves new patients and skips existing ones");

  const page = await call("/patients?page=1&limit=1&sort=name", { token });
  expect(page.data.total === 2 && page.data.pages === 2 && page.data.items[0].name === "Asha Rao", "paging and sorting");

  // Book the first free slot in the coming week (respects working hours, weekends and time zones)
  const doctorId = (await call("/doctors", { token })).data[0]._id;
  let slot = null;
  for (let d = 1; d <= 7 && !slot; d++) {
    const date = new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    const av = await call(`/doctors/${doctorId}/availability?date=${date}`, { token });
    slot = (av.data.slots || []).find((s) => s.available !== false);
  }
  expect(Boolean(slot), "a free slot found in the next week");
  const appt = await call("/appointments", {
    method: "POST",
    token,
    body: { patient: p.data._id, doctor: doctorId, scheduledAt: slot.start, reason: "Smoke test" },
  });
  expect(appt.status === 201, `appointment booked (${appt.status} ${appt.data?.message || ""})`);

  const inv = await call("/billing/invoices", {
    method: "POST",
    token,
    body: { patient: p.data._id, issue: true, lines: [{ description: "Consultation", quantity: 1, unitPrice: 50000, taxRate: 18 }] },
  });
  expect(inv.status === 201 && inv.data.total === 59000 && /^INV\//.test(inv.data.number), `invoice issued with a number (${inv.status} ${inv.data?.message || ""})`);
  const pay = await call(`/billing/invoices/${inv.data._id}/payments`, { method: "POST", token, body: { amount: 59000, method: "cash" } });
  expect(pay.status === 201, "payment recorded");
  expect((await call(`/billing/invoices/${inv.data._id}`, { token })).data.status === "paid", "invoice is paid");

  expect((await call("/analytics/overview", { token })).status === 200, "analytics");
  expect((await call("/jobs", { token })).status === 200, "background jobs list");
  expect((await call("/auth/2fa", { token })).data.enabled === false, "2FA status");
  expect((await call("/docs/openapi.json")).data.openapi === "3.0.3", "API docs");

  const changed = await call("/auth/change-password", { method: "POST", token, body: { currentPassword: "smoke-test-password", newPassword: "smoke-test-password-2" } });
  expect(changed.status === 200, "password change");
  expect((await call("/auth/me", { token })).status === 401, "old session ended after the password change");

  console.log("\nSmoke test passed.");
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
