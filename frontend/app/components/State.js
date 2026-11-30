// The three states every list or page can be in besides "has data": loading, failed, and empty.
// Using these everywhere keeps the wording, look and screen-reader behaviour the same on every page.

export function Loading({ what, className = "" }) {
  return (
    <div role="status" aria-live="polite" className={`flex items-center gap-3 text-sm text-muted py-6 ${className}`}>
      <span aria-hidden="true" className="inline-block w-4 h-4 rounded-full border-2 border-line border-t-teal animate-spin motion-reduce:animate-none" />
      <span>{what ? `Loading ${what}…` : "Loading…"}</span>
    </div>
  );
}

// `onRetry` adds a "Try again" button (use it for failed loads, not for failed actions)
export function ErrorNote({ children, onRetry, className = "" }) {
  if (!children) return null;
  return (
    <div role="alert" className={`text-sm text-clay bg-clay-soft rounded-md px-3 py-2 flex items-center gap-3 flex-wrap w-fit max-w-full ${className}`}>
      <span>{children}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="text-[13px] font-medium underline underline-offset-2 hover:text-ink-soft">
          Try again
        </button>
      )}
    </div>
  );
}

// `action` is an optional button or link that does the obvious next thing
export function Empty({ title, children, action, className = "" }) {
  return (
    <div className={`border border-dashed border-line rounded-xl px-6 md:px-8 py-10 md:py-12 text-center ${className}`}>
      <p className="font-display text-[20px] text-ink mb-1">{title}</p>
      {children && <p className="text-sm text-muted max-w-md mx-auto">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
