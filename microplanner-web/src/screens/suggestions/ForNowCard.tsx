// The plan uses an answer for now and the field team checks it: was it right, or is it something else?

import type { Issue, Location } from "../../api/types";
import { Chip } from "../../components/ui";
import { answerWords, questionOf } from "../../lib/questions";
import { reasonOf } from "../../lib/reasons";
import { STANDING } from "../../lib/suggestions";
import { when } from "../../labels";

export function ForNowCard({
  issue,
  places,
  busy,
  onRight,
  onOther,
}: {
  issue: Issue;
  places: Location[];
  busy: boolean;
  onRight: () => void;
  onOther: () => void;
}) {
  const q = questionOf(issue, places);
  return (
    <div className="c pad rise question">
      <Chip tone={STANDING.team.tone}>{STANDING.team.word}</Chip>
      <h2 className="gap-above">{q.ask}</h2>
      <dl className="facts">
        <dt>What we found</dt>
        <dd>{q.found}</dd>
        <dt>How we know</dt>
        <dd>{reasonOf(issue).source}</dd>
        <dt>For now</dt>
        <dd>
          <strong>{answerWords(issue, places)}</strong>
        </dd>
        <dt>The team finds out</dt>
        <dd>
          {issue.find_out}
          {issue.asked_team_at && <span className="muted"> (asked {when(issue.asked_team_at)})</span>}
        </dd>
      </dl>
      <h3>What did the team find?</h3>
      <div className="row">
        <button className="b" disabled={busy} onClick={onRight}>
          It is right, keep it
        </button>
        <button className="s" disabled={busy} onClick={onOther}>
          It is something else: answer again
        </button>
      </div>
    </div>
  );
}
