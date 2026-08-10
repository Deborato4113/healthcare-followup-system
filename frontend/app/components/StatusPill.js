const STYLES = {
  scheduled: "bg-sage-soft text-teal-deep",
  confirmed: "bg-teal text-white",
  completed: "bg-ink text-white",
  "no-show": "bg-clay-soft text-clay",
  cancelled: "bg-line text-muted",
};

export default function StatusPill({ status }) {
  const cls = STYLES[status] || "bg-line text-muted";
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium capitalize ${cls}`}>
      {status}
    </span>
  );
}
