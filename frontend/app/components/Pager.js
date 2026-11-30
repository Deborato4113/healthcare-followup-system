"use client";

// Previous / Next controls under a paged list. `page` starts at 1.
export default function Pager({ page, pages, total, limit, onPage, noun = "results" }) {
  if (!total) return null;
  const first = (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);
  const btn = "text-sm border border-line rounded-md px-3 py-1.5 text-ink-soft hover:bg-card disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 mt-5" aria-label="Pages">
      <p className="text-[13px] text-muted">
        Showing {first}–{last} of {total} {noun}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <span className="font-mono text-[12px] text-muted px-1">
          {page} / {pages}
        </span>
        <button type="button" className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </div>
    </nav>
  );
}
