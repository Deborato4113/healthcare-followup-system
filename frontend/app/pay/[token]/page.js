"use client";

import { useCallback, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import InvoiceDocument from "../../components/InvoiceDocument";
import { api } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";

// The page a patient opens from the link in their invoice email: view the bill, print it, pay it online.

function loadCheckout() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("Could not open the payment window. Please check your connection and try again."));
    document.body.appendChild(s);
  });
}

export default function PayPage() {
  const { token } = useParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [thanks, setThanks] = useState(false);

  const fetcher = useCallback(() => api.publicPay(token), [token]);
  const { data, error: loadError, loading, reload } = useLoad(fetcher, true);

  // Amounts and dates in the invoice's currency and the clinic's timezone
  const fmt = useMemo(() => {
    if (!data) return null;
    const locale = data.currency === "INR" ? "en-IN" : "en";
    const money = (minor) => {
      try {
        return new Intl.NumberFormat(locale, { style: "currency", currency: data.currency }).format((minor || 0) / 100);
      } catch {
        return String((minor || 0) / 100);
      }
    };
    const date = (v) => {
      try {
        return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: data.timezone || undefined }).format(new Date(v));
      } catch {
        return String(v).slice(0, 10);
      }
    };
    return { money, date };
  }, [data]);

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const [order] = await Promise.all([api.publicPayOrder(token), loadCheckout()]);
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        order_id: order.orderId,
        prefill: order.prefill,
        handler: async (resp) => {
          try {
            await api.publicPayVerify(token, {
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            });
            setThanks(true);
            reload();
          } catch (err) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      checkout.on("payment.failed", (r) => {
        setError(r?.error?.description || "The payment did not go through. Please try again.");
        setBusy(false);
      });
      checkout.open();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (loading) return <div className="px-6 py-16 text-center text-sm text-muted">Loading your invoice…</div>;
  if (loadError || !data) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="font-display text-[22px] text-ink mb-2">We could not open this invoice</p>
        <p className="text-sm text-muted">{loadError || "The link may be wrong or out of date. Please contact the clinic."}</p>
      </div>
    );
  }

  const doc = { ...data, patient: { name: data.patientName }, status: data.status };
  const open = ["unpaid", "partial"].includes(data.status);

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 space-y-6 print:p-0 print:max-w-none">
      <div className="print:hidden space-y-3">
        {thanks && (
          <p role="status" className="text-sm text-teal-deep bg-sage-soft rounded-xl px-5 py-4">
            Thank you! Your payment was received{data.status === "paid" ? " and this invoice is now fully paid." : "."}
          </p>
        )}
        {data.status === "paid" && !thanks && <p className="text-sm text-teal-deep bg-sage-soft rounded-xl px-5 py-4">This invoice has been paid in full. Thank you.</p>}
        {data.status === "void" && <p className="text-sm text-clay bg-clay-soft rounded-xl px-5 py-4">This invoice was cancelled by the clinic. You do not need to pay it.</p>}
        {error && <p role="alert" className="text-sm text-clay bg-clay-soft rounded-xl px-5 py-4">{error}</p>}
      </div>

      <InvoiceDocument doc={doc} money={fmt.money} date={fmt.date} />

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {open && data.canPayOnline && (
          <button onClick={pay} disabled={busy} className="bg-teal text-white font-medium rounded-md px-6 py-3 hover:bg-teal-deep disabled:opacity-60">
            {busy ? "Please wait…" : `Pay ${fmt.money(data.balance)} online`}
          </button>
        )}
        {open && !data.canPayOnline && (
          <p className="text-sm text-ink-soft">Online payment is not available for this clinic. Please pay at the clinic{data.paymentInstructions ? " or as described on the invoice" : ""}.</p>
        )}
        <button onClick={() => window.print()} className="text-sm text-ink-soft border border-line rounded-md px-5 py-3 hover:bg-card">Print / save as PDF</button>
      </div>
      {open && data.canPayOnline && (
        <p className="text-[12px] text-muted print:hidden">Payments are processed securely by Razorpay. You can pay by UPI, card or net banking.</p>
      )}
    </div>
  );
}
