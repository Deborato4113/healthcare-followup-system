export default function PageHeader({ eyebrow, title, description, action }) {
  return (
    <div className="px-10 pt-10 pb-6 border-b border-line flex items-start justify-between gap-6">
      <div>
        {eyebrow && (
          <p className="font-mono text-[11px] text-teal tracking-wide mb-2">{eyebrow}</p>
        )}
        <h1 className="font-display text-[32px] leading-tight text-ink">{title}</h1>
        <div className="pulse-rule mt-3 mb-2" />
        {description && <p className="text-sm text-ink-soft max-w-lg mt-1">{description}</p>}
      </div>
      {action}
    </div>
  );
}
