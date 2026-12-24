// One question with its map and its numbers. At the desk it is answered; for the field team it is asked first, and
// the answer comes when they know.

import { api } from "../../api/client";
import type { Issue, Microplan } from "../../api/types";
import { Chip } from "../../components/ui";
import { importance, IMPORTANCE_TONE, IMPORTANCE_WORDS } from "../../lib/questions";
import { isForNow, restsOnAssumed, standingOf, STANDING } from "../../lib/suggestions";
import { when } from "../../labels";
import { QuestionCard } from "../decisions/QuestionCard";
import type { Review } from "../decisions/useReview";
import type { PlanData } from "../plan/planData";
import { ForNowCard } from "../suggestions/ForNowCard";

export function OneQuestion({
  plan,
  issue,
  data,
  review,
  onUndo,
}: {
  plan: Microplan;
  issue: Issue;
  data: PlanData;
  review: Review;
  onUndo: (issueId: string) => Promise<void>;
}) {
  const { places, vehicles } = data;
  const { busy } = review;
  const forTeam = issue.step === "suggestion" || issue.asked_team_at !== null;
  const asked = issue.asked_team_at !== null;

  const ask = async () => {
    if (await review.run(() => api.askTeam(plan.id, [issue.id])))
      await review.changed("The field team is asked to check it. Nothing in the plan changed.");
  };
  const off = async (what: string) => {
    if (await review.run(() => api.teamIsDone(plan.id, issue.id))) await review.changed(what);
  };

  if (isForNow(issue))
    return (
      <ForNowCard
        issue={issue}
        places={places}
        busy={busy}
        onRight={() => void off("The team is done with it. The plan stays as it is.")}
        onOther={() => void onUndo(issue.id)}
      />
    );
  const standing = STANDING[standingOf(issue)];
  const level = importance(issue);
  return (
    <QuestionCard
      planId={plan.id}
      issue={issue}
      places={places}
      vehicles={vehicles}
      busy={busy}
      onDecide={(decision, answer) => review.decide(issue, decision, answer)}
      onChanged={review.changed}
      badge={
        forTeam ? (
          <Chip tone={standing.tone}>{standing.word}</Chip>
        ) : (
          <Chip tone={IMPORTANCE_TONE[level]}>{IMPORTANCE_WORDS[level]}</Chip>
        )
      }
      advice={forTeam && <Advice issue={issue} assumed={restsOnAssumed(issue, data.issues)} />}
      first={
        forTeam &&
        !asked && (
          <button className="b" disabled={busy} onClick={() => void ask()}>
            Ask the field team
          </button>
        )
      }
      more={(setMode) =>
        asked ? (
          <button
            className="q"
            disabled={busy}
            onClick={() => void off("Taken off the list of the team. It is still open.")}
          >
            Take it off the team’s list
          </button>
        ) : (
          !forTeam && (
            <button className="q" disabled={busy} onClick={() => setMode("ask")}>
              Ask the field team
            </button>
          )
        )
      }
    />
  );
}

function Advice({ issue, assumed }: { issue: Issue; assumed: string[] }) {
  const words = assumed.map((f) => (f === "access" ? "the road to the site" : "the distance from the depot"));
  return (
    <>
      {words.length > 0 && (
        <p className="note">
          Worked out with the default value for {words.join(" and ")}, not with values from your file. Answer the topic
          about assumed values to make this exact.
        </p>
      )}
      <p>
        {issue.asked_team_at ? `The team has this since ${when(issue.asked_team_at)}. They find out: ` : "To check: "}
        <strong>{issue.find_out}</strong>
        {issue.asked_team_at ? " When you know it, answer here." : " If you know it already, answer now."}
      </p>
    </>
  );
}
