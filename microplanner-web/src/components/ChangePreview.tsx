// "This would change: transport cost −31,200 XAF, trips 12 → 2": what a change by hand does, worked out by the
// server before the user confirms it. The server tries it and takes it back; nothing is stored.

import { useEffect, useState } from "react";
import type { TotalChange } from "../api/types";
import { changeWords } from "../lib/money";
import { useCurrency } from "./Currency";

/** The reason a preview sends: the server asks for one, as for the change itself, and stores nothing. */
export const PREVIEW_REASON = "Preview: nothing is stored";

/** Typing a number asks once the user stops, not at every key. */
const WAIT_MS = 300;

/** `load`: asks the server; `null` while there is nothing to preview. `what` changes when the change does. */
export function ChangePreview({ load, what }: { load: (() => Promise<TotalChange[]>) | null; what: string }) {
  const currency = useCurrency();
  const [state, setState] = useState<{ what: string; lines?: string[]; error?: unknown } | null>(null);

  useEffect(() => {
    if (!load) return;
    let current = true; // only the answer to the last change counts
    setState({ what });
    const timer = setTimeout(() => {
      load().then(
        (totals) => current && setState({ what, lines: changeWords(totals, currency) }),
        (error: unknown) => current && setState({ what, error }),
      );
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // `what` stands for `load`: a new function is made on every render, a new change has a new `what`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what, currency]);

  if (!load || !state) return null;
  return (
    <div className="note info small rise" role="status" aria-label="What this would change">
      {state.error ? (
        <span>
          Cannot work out what it would change:{" "}
          {state.error instanceof Error ? state.error.message : "something went wrong"}.
        </span>
      ) : !state.lines ? (
        <span className="muted">Working out what it would change…</span>
      ) : state.lines.length ? (
        <>
          <strong>This would change:</strong>
          <ul className="list flush">
            {state.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      ) : (
        <span>The totals of the plan stay the same.</span>
      )}
    </div>
  );
}
