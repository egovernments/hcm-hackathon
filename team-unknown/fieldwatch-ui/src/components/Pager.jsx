import { PAGE_SIZE } from "../utils/constants.js";

/** "21–40 of 51" between two arrows. An arrow with nowhere to go stays focusable, so the keyboard keeps its place. */
export function Pager({ label, offset, count, total, busy, onPage }) {
  const arrow = (name, icon, to, off) => (
    <button type="button" aria-label={name} title={name} aria-disabled={off || busy} onClick={() => !off && !busy && onPage(to)}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
    </button>
  );
  return (
    <nav className="fw-queue-foot" aria-label={label}>
      <span className="fw-num" aria-live="polite">{offset + 1}–{offset + count} of {total}</span>
      {total > PAGE_SIZE && (
        <span className="fw-pager">
          {arrow("Previous page", "M15 5l-7 7 7 7", Math.max(0, offset - PAGE_SIZE), offset === 0)}
          {arrow("Next page", "M9 5l7 7-7 7", offset + PAGE_SIZE, offset + count >= total)}
        </span>
      )}
    </nav>
  );
}
