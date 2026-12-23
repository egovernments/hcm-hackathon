// "If you say yes": what this answer would change, worked out by the server without changing anything.

import { api } from "../../api/client";
import type { Preview } from "../../api/types";
import { useLoad } from "../../components/ui";
import { actionWords, numberWords, topNumbers, totalWords } from "../../lib/story";
import { plural } from "../../labels";

export function Impact({ planId, issueId, no }: { planId: string; issueId: string; no: string }) {
  const preview = useLoad(() => api.previewDecision(planId, issueId, "accepted"), [planId, issueId]);
  return (
    <div className="impact">
      <div className="side-yes">
        <strong>If you say yes</strong>
        {preview.loading ? (
          <p className="muted small flush" role="status">
            Working it out…
          </p>
        ) : preview.data ? (
          <Changes preview={preview.data} />
        ) : (
          <p className="muted small flush">{preview.error instanceof Error ? preview.error.message : "Not known."}</p>
        )}
      </div>
      <div className="side-no">
        <strong>If you say no</strong>
        <p className="small flush">{no}</p>
      </div>
    </div>
  );
}

function Changes({ preview }: { preview: Preview }) {
  const { entry, totals, closes } = preview;
  const lines = totalWords(totals);
  // The totals say it best; single places only when no total moves.
  const places = lines.length ? [] : topNumbers(entry.numbers).map(numberWords);
  return (
    <ul className="list small">
      {lines.map((l) => (
        <li key={l}>
          <strong>{l}</strong>
        </li>
      ))}
      {!lines.length && entry.actions.slice(0, 3).map((a, i) => <li key={i}>{actionWords(a)}</li>)}
      {places.map((l) => (
        <li key={l}>{l}</li>
      ))}
      {!lines.length && <li>The totals of the plan stay the same.</li>}
      {closes.length > 0 && <li>It also answers {plural(closes.length, "other question")}.</li>}
    </ul>
  );
}
