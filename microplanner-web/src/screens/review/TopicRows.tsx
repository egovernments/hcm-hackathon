// The open questions of a topic as a table: answered with one click where that is enough, else opened on their own.
// Numbers next to another source are two buttons side by side: click the one to plan with.

import type { Issue, Location } from "../../api/types";
import { readEvidence, readFix, type Decision } from "../../lib/issues";
import { questionOf, withoutAdvice } from "../../lib/questions";
import { formatPercent } from "../../lib/format";
import { answersInOneClick, fineWords } from "../../lib/topics";
import { formatNumber } from "../../labels";

export interface TopicRowsProps {
  issues: Issue[];
  places: Location[];
  busy: boolean;
  onDecide: (issue: Issue, decision: Decision) => void;
  onOpen: (issue: Issue) => void;
}

/** Rules without a question of their own ask the same for every place: there the message says which one it is. */
export function questionTitle(issue: Issue, places: Location[]): string {
  const place = places.find((p) => p.id === issue.location_id)?.name;
  const { ask, found } = questionOf(issue, places);
  if (place && ask.includes(place)) return ask;
  if (issue.rule === "default_value_used") return ask;
  return withoutAdvice(issue.message) || found;
}

const isTwoNumbers = (issue: Issue) => {
  const { outside } = readEvidence(issue);
  return issue.rule === "source_gap_golden" && readFix(issue) !== null && !!outside && outside.ours !== null;
};

export function TopicRows(props: TopicRowsProps) {
  return props.issues.length > 0 && props.issues.every(isTwoNumbers) ? <Numbers {...props} /> : <Plain {...props} />;
}

function Plain({ issues, places, busy, onDecide, onOpen }: TopicRowsProps) {
  return (
    <ul className="answers">
      {issues.map((issue) => {
        const q = questionOf(issue, places);
        const quick = answersInOneClick(issue);
        const title = questionTitle(issue, places);
        return (
          <li key={issue.id} className="divided topic-row">
            <div>
              {title === q.ask ? <strong>{title}</strong> : <Message text={title} />}
              {title === q.ask && <span className="muted small block">{q.found}</span>}
            </div>
            <div className="row tight">
              {quick && (
                <button className="s small" disabled={busy} onClick={() => onDecide(issue, "accepted")}>
                  {q.onlyNote ? fineWords(issue.rule) : "Yes"}
                </button>
              )}
              {quick && !q.onlyNote && (
                <button className="s small" disabled={busy} onClick={() => onDecide(issue, "rejected")}>
                  No
                </button>
              )}
              <button
                className={quick ? "q small" : "s small"}
                disabled={busy}
                aria-label={`${quick ? "Look closer" : "Answer"}: ${title}`}
                onClick={() => onOpen(issue)}
              >
                {quick ? "Look closer" : "Answer"}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** "Gombe Sud: the plan has nothing from …": only the place stands out. */
function Message({ text }: { text: string }) {
  const [, place, rest] = /^([^:.]{1,60}): (.*)$/s.exec(text) ?? [];
  return place ? (
    <span>
      <strong>{place}</strong>
      <span className="block">{rest && rest.charAt(0).toUpperCase() + rest.slice(1)}</span>
    </span>
  ) : (
    <span>{text}</span>
  );
}

function Numbers({ issues, places, busy, onDecide, onOpen }: TopicRowsProps) {
  return (
    <div className="scroll">
      <p className="muted small">Click the number to plan with.</p>
      <table className="t">
        <thead>
          <tr>
            <th>Village</th>
            <th className="r">My file</th>
            <th className="r">Last campaign</th>
            <th className="r">Difference</th>
            <th>
              <span className="visually-hidden">More</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {issues.map((issue) => {
            const outside = readEvidence(issue).outside;
            const name = places.find((p) => p.id === issue.location_id)?.name ?? "This place";
            if (!outside) return null;
            return (
              <tr key={issue.id}>
                <th scope="row">{name}</th>
                <td className="r">
                  <button
                    className="s small"
                    disabled={busy}
                    aria-label={`${name}: keep ${formatNumber(outside.ours)} from my file`}
                    onClick={() => onDecide(issue, "rejected")}
                  >
                    {formatNumber(outside.ours)}
                  </button>
                </td>
                <td className="r">
                  <button
                    className="s small"
                    disabled={busy}
                    aria-label={`${name}: use ${formatNumber(outside.value)} from the last campaign`}
                    onClick={() => onDecide(issue, "accepted")}
                  >
                    {formatNumber(outside.value)}
                  </button>
                </td>
                <td className="r">{outside.gapPercent === null ? "—" : formatPercent(outside.gapPercent)}</td>
                <td>
                  <button
                    className="q small"
                    disabled={busy}
                    aria-label={`Look closer: ${name}`}
                    onClick={() => onOpen(issue)}
                  >
                    Look closer
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
