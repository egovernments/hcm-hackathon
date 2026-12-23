// "Still to check on the ground": the suggestions nobody has confirmed, and the answers that are only for now.

import type { Issue, Location } from "../../api/types";
import { Chip } from "../../components/ui";
import { answerWords, questionOf } from "../../lib/questions";
import { isForNow, STANDING, standingOf } from "../../lib/suggestions";
import { ShowMore, useShown } from "../plan/Filters";
import { TeamList } from "../suggestions/TeamList";

export function ToCheck({ planId, issues, places }: { planId: string; issues: Issue[]; places: Location[] }) {
  const [shown, more] = useShown(8, "all");
  return (
    <>
      <h2 className="gap-above-lg">Still to check on the ground</h2>
      <p>
        The plan is complete without these. When the team knows more, choose “Change the plan” above and enter it under
        “Suggestions”: the plan becomes a new version.
      </p>
      <div className="c pad">
        <ul className="answers">
          {issues.slice(0, shown).map((issue) => {
            const { word, tone } = STANDING[standingOf(issue)];
            return (
              <li key={issue.id} className="divided">
                <div className="row tight">
                  <strong className="grow">{questionOf(issue, places).ask}</strong>
                  <Chip tone={tone}>{word}</Chip>
                </div>
                <div className="small">{issue.find_out}</div>
                {isForNow(issue) && (
                  <div className="small muted">The plan uses for now: {answerWords(issue, places)}</div>
                )}
              </li>
            );
          })}
        </ul>
        <ShowMore shown={shown} total={issues.length} onMore={more} noun="suggestion" />
        <div className="row gap-above">
          <TeamList planId={planId} />
        </div>
      </div>
    </>
  );
}
