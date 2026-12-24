// What people answered and changed, newest first, with what came of it. Used by "Decisions" (with Undo) and by
// "Final plan" (to read).

import type { StoryEntry } from "../../api/types";
import { ruleLabel } from "../../lib/issues";
import { withoutAdvice } from "../../lib/questions";
import { actionWords, headline, numberWords, topNumbers } from "../../lib/story";
import { formatNumber, plural, when } from "../../labels";
import { useCurrency } from "../../components/Currency";
import { ShowMore, useShown } from "../plan/Filters";

export function Answered({
  story,
  busy = false,
  onUndo,
}: {
  story: StoryEntry[];
  busy?: boolean;
  /** Empty: only to read. */
  onUndo?: (entry: StoryEntry) => void;
}) {
  const [shown, more] = useShown(10, "all");
  return (
    <div className="c pad">
      <ul className="answers">
        {story.slice(0, shown).map((entry) => (
          <Entry key={entry.seq} entry={entry} busy={busy} onUndo={onUndo} />
        ))}
      </ul>
      <ShowMore shown={shown} total={story.length} onMore={more} noun="answer" />
    </div>
  );
}

function Entry({ entry, busy, onUndo }: { entry: StoryEntry; busy: boolean; onUndo?: (entry: StoryEntry) => void }) {
  const numbers = topNumbers(entry.numbers);
  const currency = useCurrency();
  return (
    <li className="divided">
      <div className="row tight">
        <span className="grow">
          <strong>{headline(entry)}</strong>
          <span className="muted small">
            {" "}
            · {entry.rule ? ruleLabel(entry.rule) : "Changed by hand"} · {when(entry.at)}
          </span>
        </span>
        {onUndo && entry.issue_id && entry.can_undo && (
          <button className="q small" disabled={busy} onClick={() => onUndo(entry)}>
            Undo
          </button>
        )}
      </div>
      {entry.question && <div className="muted small">{withoutAdvice(entry.question)}</div>}
      {entry.actions.length > 1 && (
        <ul className="list small">
          {entry.actions.slice(1, 6).map((a, i) => (
            <li key={i}>{actionWords(a)}</li>
          ))}
        </ul>
      )}
      {numbers.length > 0 && (
        <div className="small">
          {numbers.map((n) => numberWords(n, currency)).join(" · ")}
          {entry.numbers_changed > numbers.length && (
            <span className="muted">
              {" "}
              · and {formatNumber(entry.numbers_changed - numbers.length)} more{" "}
              {plural(entry.numbers_changed - numbers.length, "number").replace(/^\S+ /, "")}
            </span>
          )}
        </div>
      )}
      {entry.reason && <div className="small">Why: “{entry.reason}”</div>}
    </li>
  );
}
