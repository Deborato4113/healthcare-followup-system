// A labelled form control. Wrapping the control in <label> links them for screen readers
// and makes clicking the label focus the input.

export const inputClass =
  "w-full border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-teal bg-white";

export default function Field({ label, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-[12px] font-medium text-ink-soft mb-1.5">{label}</span>
      {children}
    </label>
  );
}
