const STYLES = {
  draft: "bg-line text-muted",
  unpaid: "bg-clay-soft text-clay",
  partial: "bg-sage-soft text-teal-deep",
  paid: "bg-teal text-white",
  void: "bg-line text-muted line-through",
};

const LABELS = { draft: "Draft", unpaid: "Unpaid", partial: "Part paid", paid: "Paid", void: "Void" };

export default function InvoiceStatus({ status }) {
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium ${STYLES[status] || "bg-line text-muted"}`}>
      {LABELS[status] || status}
    </span>
  );
}
