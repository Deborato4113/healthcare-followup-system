// The printable invoice. Used for staff (billing/[id]) and for the patient's pay page, so both show the same
// document. `doc` is a plain object (see billing/[id]/page.js for the shape); `money(minor)` and `date(value)`
// format amounts and dates for the viewer.

const TITLES = { void: "VOID", draft: "DRAFT" };

export default function InvoiceDocument({ doc, money, date }) {
  const taxed = doc.taxTotal > 0;
  const split = doc.gstSplit && taxed;
  const hasDiscount = doc.discountTotal > 0;

  return (
    <article className="relative bg-white border border-line rounded-xl p-10 text-ink print:border-0 print:rounded-none print:p-0" aria-label={`Invoice ${doc.number || "draft"}`}>
      {(doc.status === "void" || doc.status === "draft") && (
        <p className="absolute top-8 right-10 font-display text-[36px] tracking-widest text-clay/30 rotate-[-8deg] select-none" aria-hidden="true">
          {TITLES[doc.status]}
        </p>
      )}

      <header className="flex justify-between gap-8 border-b border-line pb-6">
        <div>
          <p className="font-display text-[26px] leading-tight">{doc.clinic.name}</p>
          {doc.clinic.address && <p className="text-sm text-ink-soft whitespace-pre-line">{doc.clinic.address}</p>}
          <p className="text-sm text-ink-soft">{[doc.clinic.phone, doc.clinic.email].filter(Boolean).join(" · ")}</p>
          {doc.clinic.taxId && <p className="text-sm text-ink-soft mt-1">{doc.clinic.taxName || "Tax"} no: <span className="font-mono">{doc.clinic.taxId}</span></p>}
        </div>
        <div className="text-right">
          <p className="font-mono text-[12px] tracking-wide text-teal">{taxed ? "TAX INVOICE" : "INVOICE"}</p>
          <p className="font-display text-[22px]">{doc.number || "Not issued yet"}</p>
          {doc.issueDate && <p className="text-sm text-ink-soft">Date: {date(doc.issueDate)}</p>}
          {doc.dueDate && doc.status !== "paid" && <p className="text-sm text-ink-soft">Due: {date(doc.dueDate)}</p>}
        </div>
      </header>

      <section className="py-5 grid grid-cols-2 gap-6 text-sm">
        <div>
          <p className="font-mono text-[11px] text-muted mb-1">BILLED TO</p>
          <p className="font-medium">{doc.patient.name}</p>
          <p className="text-ink-soft">{[doc.patient.phone, doc.patient.email].filter(Boolean).join(" · ")}</p>
        </div>
        {doc.doctorName && (
          <div>
            <p className="font-mono text-[11px] text-muted mb-1">DOCTOR</p>
            <p className="font-medium">{doc.doctorName}</p>
          </div>
        )}
      </section>

      <table className="w-full text-sm">
        <thead className="text-left text-[11px] text-muted font-mono border-y border-line">
          <tr>
            <th className="py-2 pr-2 font-normal w-8">#</th>
            <th className="py-2 pr-2 font-normal">DESCRIPTION</th>
            <th className="py-2 px-2 font-normal text-right">QTY</th>
            <th className="py-2 px-2 font-normal text-right">RATE</th>
            {hasDiscount && <th className="py-2 px-2 font-normal text-right">DISCOUNT</th>}
            {taxed && <th className="py-2 px-2 font-normal text-right">TAX %</th>}
            <th className="py-2 pl-2 font-normal text-right">AMOUNT</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {doc.lines.map((l, i) => (
            <tr key={i}>
              <td className="py-2.5 pr-2 text-muted">{i + 1}</td>
              <td className="py-2.5 pr-2">
                {l.description}
                {l.code && <span className="block text-[11px] text-muted font-mono">{l.code}</span>}
              </td>
              <td className="py-2.5 px-2 text-right font-mono">{l.quantity}</td>
              <td className="py-2.5 px-2 text-right font-mono">{money(l.unitPrice)}</td>
              {hasDiscount && <td className="py-2.5 px-2 text-right font-mono">{l.discount ? money(l.discount) : "–"}</td>}
              {taxed && <td className="py-2.5 px-2 text-right font-mono">{l.taxRate}%</td>}
              <td className="py-2.5 pl-2 text-right font-mono">{money(l.taxable)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="grid grid-cols-2 gap-8 mt-6">
        <div className="text-sm">
          {taxed && (
            <table className="w-full text-[13px]">
              <thead className="text-left text-[11px] text-muted font-mono border-b border-line">
                <tr>
                  <th className="py-1.5 font-normal">TAX %</th>
                  <th className="py-1.5 font-normal text-right">TAXABLE</th>
                  {split && !doc.interState && (<><th className="py-1.5 font-normal text-right">CGST</th><th className="py-1.5 font-normal text-right">SGST</th></>)}
                  {split && doc.interState && <th className="py-1.5 font-normal text-right">IGST</th>}
                  {!split && <th className="py-1.5 font-normal text-right">TAX</th>}
                </tr>
              </thead>
              <tbody>
                {doc.taxBreakup.filter((b) => b.rate > 0).map((b) => (
                  <tr key={b.rate}>
                    <td className="py-1">{b.rate}%</td>
                    <td className="py-1 text-right font-mono">{money(b.taxable)}</td>
                    {split && !doc.interState && (<><td className="py-1 text-right font-mono">{money(b.cgst)}</td><td className="py-1 text-right font-mono">{money(b.sgst)}</td></>)}
                    {split && doc.interState && <td className="py-1 text-right font-mono">{money(b.igst)}</td>}
                    {!split && <td className="py-1 text-right font-mono">{money(b.tax)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <dl className="text-sm space-y-1.5">
          <Row label="Amount" value={money(doc.gross)} />
          {hasDiscount && <Row label="Discount" value={`− ${money(doc.discountTotal)}`} />}
          {taxed && <Row label="Taxable value" value={money(doc.taxableTotal)} />}
          {split && !doc.interState && (<><Row label="CGST" value={money(doc.cgstTotal)} /><Row label="SGST" value={money(doc.sgstTotal)} /></>)}
          {split && doc.interState && <Row label="IGST" value={money(doc.igstTotal)} />}
          {taxed && !split && <Row label={doc.clinic.taxName || "Tax"} value={money(doc.taxTotal)} />}
          <div className="border-t border-line pt-2 mt-2">
            <Row label="Total" value={money(doc.total)} strong />
          </div>
          {doc.amountPaid > 0 && <Row label="Paid" value={`− ${money(doc.amountPaid)}`} />}
          {doc.status !== "draft" && doc.status !== "void" && (
            <div className="border-t border-line pt-2 mt-2">
              <Row label="Balance due" value={money(doc.balance)} strong />
            </div>
          )}
        </dl>
      </div>

      {doc.totalInWords && <p className="text-[13px] text-ink-soft mt-5"><span className="text-muted">In words: </span>{doc.totalInWords}</p>}

      {doc.status === "void" && doc.voidReason && <p className="text-sm text-clay mt-4">This invoice was cancelled: {doc.voidReason}</p>}
      {doc.notes && <p className="text-sm text-ink-soft mt-4 whitespace-pre-wrap"><span className="text-muted">Note: </span>{doc.notes}</p>}

      {(doc.paymentInstructions || doc.terms) && (
        <footer className="mt-6 pt-4 border-t border-line text-[13px] text-ink-soft space-y-2">
          {doc.paymentInstructions && <p className="whitespace-pre-wrap"><span className="text-muted">How to pay: </span>{doc.paymentInstructions}</p>}
          {doc.terms && <p className="whitespace-pre-wrap"><span className="text-muted">Terms: </span>{doc.terms}</p>}
        </footer>
      )}
    </article>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className={`flex justify-between gap-6 ${strong ? "font-medium text-[15px]" : "text-ink-soft"}`}>
      <dt>{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  );
}
