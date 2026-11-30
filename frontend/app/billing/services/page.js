"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import PageHeader from "../../components/PageHeader";
import Modal from "../../components/Modal";
import Field, { inputClass } from "../../components/Field";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";
import { useFormat } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { toInput, toMinor } from "../../lib/money";
import { can } from "../../lib/permissions";
import { ErrorNote, Loading } from "../../components/State";

function ServiceDialog({ service, taxName, onClose, onDone }) {
  const [form, setForm] = useState({
    name: service?.name || "",
    price: service ? toInput(service.price) : "",
    taxRate: String(service?.taxRate ?? 0),
    code: service?.code || "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    const price = toMinor(form.price);
    const taxRate = Number(form.taxRate === "" ? 0 : form.taxRate);
    if (price === null) return setError("Enter a valid price");
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return setError("The tax rate must be between 0 and 100");
    setBusy(true);
    setError("");
    try {
      const payload = { name: form.name, price, taxRate, code: form.code };
      if (service) await api.updateService(service._id, payload);
      else await api.createService(payload);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={service ? "Edit service" : "Add service"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <input required autoFocus maxLength={120} value={form.name} onChange={set("name")} className={inputClass} placeholder="Consultation" />
        </Field>
        <div className="grid grid-cols-3 gap-4">
          <Field label="Price">
            <input required inputMode="decimal" value={form.price} onChange={set("price")} className={inputClass} placeholder="500.00" />
          </Field>
          <Field label={`${taxName} %`}>
            <input inputMode="decimal" value={form.taxRate} onChange={set("taxRate")} className={inputClass} />
          </Field>
          <Field label="SAC / HSN code">
            <input maxLength={20} value={form.code} onChange={set("code")} className={inputClass} />
          </Field>
        </div>
        <p className="text-[12px] text-muted">Changing a price here never changes invoices that already exist.</p>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="text-sm text-ink-soft px-4 py-2">Cancel</button>
          <button type="submit" disabled={busy} className="bg-teal text-white text-sm font-medium rounded-md px-5 py-2 hover:bg-teal-deep disabled:opacity-60">
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function ServicesPage() {
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const [editing, setEditing] = useState(null); // service object, or {} for a new one
  const [error, setError] = useState("");
  const isAdmin = user ? can(user.role, "billing.manage") : false;

  const fetcher = useCallback(() => api.getServices(isAdmin), [isAdmin]);
  const { data, error: loadError, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  if (!ready || !user) return null;
  const taxName = user.clinic?.billing?.taxName || "Tax";

  async function toggle(s) {
    setError("");
    try {
      await api.updateService(s._id, { active: !s.active });
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="BILLING"
        title="Price list"
        description="The services you charge for. Pick them on an invoice to fill in the price and tax automatically."
        action={
          <div className="flex gap-2">
            <Link href="/billing" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Back</Link>
            {isAdmin && (
              <button onClick={() => setEditing({})} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep">Add service</button>
            )}
          </div>
        }
      />
      <div className="px-10 py-8 space-y-4">
        {(loadError || error) && <ErrorNote>{loadError || error}</ErrorNote>}
        {loading && <Loading />}
        {!loading && data && data.length === 0 && (
          <div className="border border-dashed border-line rounded-xl px-8 py-12 text-center">
            <p className="font-display text-[20px] text-ink mb-1">No services yet</p>
            <p className="text-sm text-muted">{isAdmin ? "Add your first one, for example Consultation." : "Ask an admin to add the clinic's services."}</p>
          </div>
        )}
        {data && data.length > 0 && (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-left text-[12px] text-muted font-mono border-b border-line">
                <tr>
                  <th className="px-5 py-3 font-normal">SERVICE</th>
                  <th className="px-3 py-3 font-normal">CODE</th>
                  <th className="px-3 py-3 font-normal text-right">PRICE</th>
                  <th className="px-3 py-3 font-normal text-right">{taxName.toUpperCase()} %</th>
                  {isAdmin && <th className="px-5 py-3 font-normal" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.map((s) => (
                  <tr key={s._id} className={s.active ? "" : "opacity-50"}>
                    <td className="px-5 py-3 text-ink">{s.name}{!s.active && <span className="text-[11px] text-muted ml-2">(hidden)</span>}</td>
                    <td className="px-3 py-3 font-mono text-[12px] text-muted">{s.code || "–"}</td>
                    <td className="px-3 py-3 text-right font-mono">{fmt.minor(s.price)}</td>
                    <td className="px-3 py-3 text-right font-mono">{s.taxRate}%</td>
                    {isAdmin && (
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <button onClick={() => setEditing(s)} className="text-[12px] text-teal hover:text-teal-deep mr-4">Edit</button>
                        <button onClick={() => toggle(s)} className="text-[12px] text-muted hover:text-ink">{s.active ? "Hide" : "Show"}</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <ServiceDialog
          service={editing._id ? editing : null}
          taxName={taxName}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
