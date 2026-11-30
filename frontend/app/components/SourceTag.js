const LABELS = { public: "Online", waitlist: "Waiting list", recurring: "Repeat" };

// Small tag showing how an appointment was made (nothing for ordinary staff bookings).
export default function SourceTag({ source }) {
  if (!LABELS[source]) return null;
  return (
    <span className="ml-2 text-[10px] font-mono uppercase tracking-wide bg-sage-soft text-teal-deep rounded px-1.5 py-0.5 align-middle">
      {LABELS[source]}
    </span>
  );
}
