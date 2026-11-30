"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import PageHeader from "../../components/PageHeader";
import InvoiceEditor from "../../components/InvoiceEditor";
import { useRequireAuth } from "../../lib/auth";
import { Loading } from "../../components/State";

function NewInvoice() {
  const params = useSearchParams();
  return <InvoiceEditor initialPatient={params.get("patient") || ""} appointment={params.get("appointment") || ""} />;
}

export default function NewInvoicePage() {
  const { user, ready } = useRequireAuth();
  if (!ready || !user) return null;
  return (
    <div>
      <PageHeader eyebrow="BILLING" title="New invoice" description="Choose the patient, add what you are charging for, then issue the invoice." />
      <Suspense fallback={<Loading className="px-4 md:px-10" />}>
        <NewInvoice />
      </Suspense>
    </div>
  );
}
