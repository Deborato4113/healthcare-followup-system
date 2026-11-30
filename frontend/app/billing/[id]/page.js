"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import InvoiceDocument from "../../components/InvoiceDocument";
import InvoiceStatus from "../../components/InvoiceStatus";
import PaymentDialog from "../../components/PaymentDialog";
import ReasonDialog from "../../components/ReasonDialog";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";
import { doctorLabel, useFormat } from "../../lib/format";
import { useLoad } from "../../lib/useLoad";
import { can } from "../../lib/permissions";
import { ErrorNote, Loading } from "../../components/State";

const METHOD_LABELS = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank / cheque", online: "Online (Razorpay)", insurance: "Insurance", other: "Other" };

// Drafts have no frozen copy of the clinic details yet, so the current ones are shown
function toDocument(inv, clinic) {
  const s = inv.snapshot?.clinicName ? inv.snapshot : null;
  const patient = inv.patient && typeof inv.patient === "object" ? inv.patient : {};
  return {
    status: inv.status,
    number: inv.number,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    clinic: {
      name: s?.clinicName || clinic.name,
      address: s ? s.clinicAddress : clinic.address,
      phone: s ? s.clinicPhone : clinic.phone,
      email: s ? s.clinicEmail : clinic.email,
      taxId: s ? s.taxId : clinic.billing?.taxId,
      taxName: s?.taxName || clinic.billing?.taxName,
    },
    patient: { name: s?.patientName || patient.name, phone: s?.patientPhone || patient.phone, email: s?.patientEmail || patient.email },
    doctorName: s?.doctorName || (inv.doctor?.name ? doctorLabel(inv.doctor.name) : undefined),
    lines: inv.lines,
    taxBreakup: inv.taxBreakup,
    gross: inv.gross,
    discountTotal: inv.discountTotal,
    taxableTotal: inv.taxableTotal,
    taxTotal: inv.taxTotal,
    cgstTotal: inv.cgstTotal,
    sgstTotal: inv.sgstTotal,
    igstTotal: inv.igstTotal,
    interState: inv.interState,
    gstSplit: s ? Boolean(s.gstSplit) : Boolean(clinic.billing?.gstSplit),
    total: inv.total,
    amountPaid: inv.amountPaid,
    balance: inv.balance,
    totalInWords: inv.totalInWords,
    paymentInstructions: s ? s.paymentInstructions : clinic.billing?.paymentInstructions,
    terms: s ? s.terms : clinic.billing?.terms,
    notes: inv.notes,
    voidReason: inv.voidReason,
  };
}

export default function InvoicePage() {
  const { id } = useParams();
  const router = useRouter();
  const { user, ready } = useRequireAuth();
  const fmt = useFormat();
  const [dialog, setDialog] = useState(null); // "pay" | "void" | { reverse: payment }
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const fetcher = useCallback(() => api.getInvoice(id), [id]);
  const { data: inv, error: loadError, loading, reload } = useLoad(fetcher, ready && Boolean(user));

  if (!ready || !user) return null;
  if (loading) return <Loading what="invoice" className="px-4 md:px-10" />;
  if (loadError || !inv) {
    return (
      <div className="px-10 py-10">
        <ErrorNote className="mb-4">{loadError || "Invoice not found"}</ErrorNote>
        <p><Link href="/billing" className="text-teal underline text-sm">Back to invoices</Link></p>
      </div>
    );
  }

  const isAdmin = can(user.role, "billing.manage");
  const open = ["unpaid", "partial"].includes(inv.status);
  const issued = inv.status !== "draft";
  const patientId = inv.patient?._id || inv.patient;
  const hasMoney = inv.payments.some((p) => p.status === "received");

  async function run(name, fn) {
    setBusy(name);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const issue = () => run("issue", async () => {
    await api.issueInvoice(inv._id);
    reload();
  });
  const send = () => run("send", async () => {
    const r = await api.sendInvoice(inv._id);
    setMessage(`Invoice emailed to ${r.sentTo}.`);
    reload();
  });
  const removeDraft = () => {
    if (!window.confirm("Delete this draft? This cannot be undone.")) return;
    run("delete", async () => {
      await api.deleteInvoice(inv._id);
      router.push("/billing");
    });
  };
  const copyLink = () => run("copy", async () => {
    await navigator.clipboard.writeText(inv.payLink);
    setMessage("Payment link copied. Anyone with it can view and pay this invoice.");
  });

  const doc = toDocument(inv, user.clinic);

  return (
    <div>
      <div className="px-10 pt-8 pb-5 border-b border-line flex items-center justify-between gap-6 print:hidden">
        <div className="flex items-center gap-4">
          <Link href="/billing" className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Back</Link>
          <div>
            <h1 className="font-display text-[26px] leading-tight text-ink">{inv.number || "Draft invoice"}</h1>
            <p className="text-[13px] text-muted">
              <Link href={`/patients/${patientId}`} className="hover:text-teal">{doc.patient.name}</Link>
            </p>
          </div>
          <InvoiceStatus status={inv.status} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {inv.status === "draft" && (
            <>
              <Link href={`/billing/${inv._id}/edit`} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Edit</Link>
              <button disabled={Boolean(busy)} onClick={removeDraft} className="text-sm text-clay border border-clay rounded-md px-4 py-2 hover:bg-clay-soft disabled:opacity-60">Delete</button>
              <button disabled={Boolean(busy)} onClick={issue} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep disabled:opacity-60">
                {busy === "issue" ? "Issuing…" : "Issue invoice"}
              </button>
            </>
          )}
          {open && (
            <button onClick={() => setDialog("pay")} className="bg-teal text-white text-sm font-medium rounded-md px-4 py-2 hover:bg-teal-deep">Record payment</button>
          )}
          {issued && inv.status !== "void" && (
            <>
              <button disabled={Boolean(busy)} onClick={send} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card disabled:opacity-60">
                {busy === "send" ? "Sending…" : inv.sentAt ? "Email again" : "Email to patient"}
              </button>
              {open && <button onClick={copyLink} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Copy pay link</button>}
            </>
          )}
          <button onClick={() => window.print()} className="text-sm text-ink-soft border border-line rounded-md px-4 py-2 hover:bg-card">Print</button>
          {isAdmin && inv.status === "unpaid" && !hasMoney && (
            <button onClick={() => setDialog("void")} className="text-sm text-clay border border-clay rounded-md px-4 py-2 hover:bg-clay-soft">Void</button>
          )}
        </div>
      </div>

      <div className="px-10 py-8 space-y-8 max-w-5xl print:p-0 print:max-w-none">
        <div className="space-y-2 print:hidden">
          {message && <p role="status" className="text-sm text-teal-deep bg-sage-soft inline-block px-3 py-2 rounded-md">{message}</p>}
          {error && <ErrorNote>{error}</ErrorNote>}
          {inv.status === "draft" && (
            <p className="text-sm text-ink-soft">This is a draft. It has no number yet and the patient cannot see it. Issue it when it is ready.</p>
          )}
          {inv.sentAt && <p className="text-[12px] text-muted">Emailed to the patient on {fmt.dateTime(inv.sentAt)}.</p>}
        </div>

        <InvoiceDocument doc={doc} money={fmt.minor} date={fmt.date} />

        {issued && (
          <section className="print:hidden">
            <h2 className="font-display text-[20px] text-ink mb-3">Payments</h2>
            {inv.payments.length === 0 && <p className="text-sm text-muted">No payments recorded yet.</p>}
            {inv.payments.some((p) => p.status === "unapplied") && (
              <p role="alert" className="text-sm text-clay bg-clay-soft rounded-xl px-5 py-3 mb-3">
                An online payment arrived after this invoice was already settled. That money has been received by Razorpay but is not counted here.
                Please refund it from your Razorpay dashboard.
              </p>
            )}
            {inv.payments.length > 0 && (
              <div className="bg-card border border-line rounded-xl divide-y divide-line">
                {inv.payments.map((p) => (
                  <div key={p._id} className="px-5 py-3 flex items-center justify-between gap-4 text-sm">
                    <div className="min-w-0">
                      <p className={p.status === "received" ? "text-ink" : "text-muted line-through"}>
                        {fmt.minor(p.amount)} · {METHOD_LABELS[p.method] || p.method}
                        {p.reference ? ` · ${p.reference}` : ""}
                      </p>
                      <p className="text-[12px] text-muted">
                        {fmt.date(p.receivedAt)}
                        {p.recordedBy?.name ? ` · recorded by ${p.recordedBy.name}` : p.method === "online" ? " · paid by the patient online" : ""}
                        {p.note ? ` · ${p.note}` : ""}
                        {p.status === "reversed" ? ` · reversed: ${p.reversalReason || ""}` : ""}
                        {p.status === "unapplied" ? " · NOT COUNTED, needs refund" : ""}
                      </p>
                    </div>
                    {isAdmin && p.status === "received" && (
                      <button onClick={() => setDialog({ reverse: p })} className="text-[12px] text-clay border border-clay rounded-md px-2.5 py-1 hover:bg-clay-soft shrink-0">
                        Reverse
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {dialog === "pay" && (
        <PaymentDialog
          invoice={inv}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === "void" && (
        <ReasonDialog
          title={`Void invoice ${inv.number}`}
          description="A voided invoice stays in your records with its number, but it no longer counts as money owed. This cannot be undone."
          confirmLabel="Void invoice"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await api.voidInvoice(inv._id, reason);
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog?.reverse && (
        <ReasonDialog
          title={`Reverse ${fmt.minor(dialog.reverse.amount)} payment`}
          description={
            dialog.reverse.method === "online"
              ? "This only changes your records. Refund the patient from your Razorpay dashboard first, otherwise your books will not match the money."
              : "Use this if the payment was entered by mistake. It stays in the history, marked as reversed."
          }
          confirmLabel="Reverse payment"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await api.reversePayment(dialog.reverse._id, reason);
            setDialog(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
