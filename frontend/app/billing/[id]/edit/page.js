"use client";

import { useCallback } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PageHeader from "../../../components/PageHeader";
import InvoiceEditor from "../../../components/InvoiceEditor";
import { api } from "../../../lib/api";
import { useRequireAuth } from "../../../lib/auth";
import { useLoad } from "../../../lib/useLoad";
import { ErrorNote, Loading } from "../../../components/State";

export default function EditInvoicePage() {
  const { id } = useParams();
  const { user, ready } = useRequireAuth();
  const fetcher = useCallback(() => api.getInvoice(id), [id]);
  const { data, error, loading } = useLoad(fetcher, ready && Boolean(user));

  if (!ready || !user) return null;

  return (
    <div>
      <PageHeader eyebrow="BILLING" title="Edit draft invoice" description="Only drafts can be edited. Once issued, an invoice is final." />
      {loading && <Loading className="px-4 md:px-10" />}
      {error && <ErrorNote className="mx-4 md:mx-10 my-6 md:my-8">{error}</ErrorNote>}
      {data && data.status !== "draft" && (
        <p className="px-10 py-8 text-sm text-ink-soft">
          This invoice has been issued and cannot be edited. <Link href={`/billing/${id}`} className="text-teal underline">Open it</Link>
        </p>
      )}
      {data && data.status === "draft" && <InvoiceEditor invoice={data} />}
    </div>
  );
}
