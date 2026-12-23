// Step 6, "Suggestions": what somebody should check on the ground. A list and a map, not a quiz: nothing here stops
// the plan, and nothing changes until the user confirms it.

import { useState } from "react";
import { api } from "../../api/client";
import type { Issue, Microplan } from "../../api/types";
import { Chip, ErrorNote, Spinner } from "../../components/ui";
import { isForNow, restsOnAssumed, standingOf, STANDING, suggestionsOf, type Standing } from "../../lib/suggestions";
import { plural, when } from "../../labels";
import { go } from "../../route";
import { Answered } from "../decisions/Answered";
import { QuestionCard } from "../decisions/QuestionCard";
import { QuestionList } from "../decisions/QuestionList";
import { LastChange, ReadOnlyNote, ReviewFrame } from "../decisions/ReviewFrame";
import { useReview } from "../decisions/useReview";
import { BuildingsPanel } from "../plan/Buildings";
import { AddPlace } from "../plan/PlanEdits";
import { ForNowCard } from "./ForNowCard";
import { TeamList } from "./TeamList";
import { TryButton } from "../try/TryButton";

export function Suggestions({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const review = useReview(plan, onChange);
  const [picked, setPicked] = useState<string | null>(null);
  const { data, editable, busy } = review;

  if (!data) return review.error ? <ErrorNote error={review.error} /> : <Spinner label="Loading the suggestions…" />;
  const { places, story, vehicles } = data;
  const items = suggestionsOf(data.issues);
  const of = (standing: Standing) => items.filter((i) => standingOf(i) === standing);
  const [fresh, withTeam] = [of("new"), of("team")];
  const toCheck = [...fresh, ...withTeam];
  const current = toCheck.find((i) => i.id === picked) ?? toCheck[0];
  const done = new Set([...of("confirmed"), ...of("not_needed")].map((i) => i.id));
  const answers = story.filter((e) => e.issue_id !== null && done.has(e.issue_id));

  const ask = async (issues: Issue[]) => {
    const asked = await review.run(() =>
      api.askTeam(
        plan.id,
        issues.map((i) => i.id),
      ),
    );
    if (!asked) return;
    setPicked(null);
    await review.changed(`${plural(asked.asked, "suggestion")} now with the team. Nothing in the plan changed.`);
  };
  const off = async (issue: Issue, what: string) => {
    if (await review.run(() => api.teamIsDone(plan.id, issue.id))) await review.changed(what);
  };
  const undo = async (issueId: string) => {
    if (await review.undo(issueId)) setPicked(issueId);
  };
  /** The team found something else: the first answer goes, and the question is asked again at its own step. */
  const again = async (issue: Issue) => {
    if (!(await review.undo(issue.id))) return;
    if (issue.step === "decision") go({ page: "plan", id: plan.id, step: "decisions" });
    else setPicked(issue.id);
  };

  return (
    <ReviewFrame review={review} data={data}>
      <div className="row page-head">
        <h1 className="big grow flush">
          {toCheck.length
            ? `${plural(toCheck.length, "suggestion")} to check on the ground`
            : "No suggestion is open ✓"}
        </h1>
        {editable && <TryButton plan={plan} from="suggestions" />}
      </div>
      <p className="lead">
        These come mostly from estimates, such as houses seen on satellite pictures. Someone who knows the area should
        verify them first. <strong>Your plan is complete without them</strong>, and nothing changes until you confirm
        it.
      </p>
      {!editable && <ReadOnlyNote plan={plan} />}

      <ol className="how">
        <li>
          <strong>Ask the team.</strong> Mark what the field team should verify, and share the list with them.
        </li>
        <li>
          <strong>They check it</strong> on the ground, and write down what they find.
        </li>
        <li>
          <strong>You enter the answer here.</strong> Only then does the plan change. Is the plan final already? Open it
          again on the last page: it becomes a new version.
        </li>
      </ol>
      <div className="row spaced">
        {Object.entries(STANDING).map(([key, { word, tone }]) => (
          <Chip key={key} tone={tone}>
            {word}: {of(key as Standing).length}
          </Chip>
        ))}
        {toCheck.length > 0 && <TeamList planId={plan.id} />}
        {editable && fresh.length > 1 && (
          <button className="q" disabled={busy} onClick={() => void ask(fresh)}>
            Ask the team about the {fresh.length} new ones
          </button>
        )}
      </div>
      <LastChange review={review} data={data} onUndo={(id) => void undo(id)} />

      {current && (
        <div className="cols" id="questions">
          <div className="main">
            {!editable ? (
              <p className="muted">Open the plan again to answer these.</p>
            ) : isForNow(current) ? (
              <ForNowCard
                key={current.id}
                issue={current}
                places={places}
                busy={busy}
                onRight={() => void off(current, "The team is done with it. The plan stays as it is.")}
                onOther={() => void again(current)}
              />
            ) : (
              <QuestionCard
                key={current.id}
                planId={plan.id}
                issue={current}
                places={places}
                vehicles={vehicles}
                busy={busy}
                onDecide={(decision, answer) => review.decide(current, decision, answer)}
                onChanged={(what) => {
                  setPicked(current.id);
                  return review.changed(what);
                }}
                badge={<Badge issue={current} />}
                advice={<Advice issue={current} assumed={restsOnAssumed(current, data.issues)} plan={plan} />}
                first={
                  current.asked_team_at === null && (
                    <button className="b" disabled={busy} onClick={() => void ask([current])}>
                      Ask the team to check it
                    </button>
                  )
                }
                more={() =>
                  current.asked_team_at !== null && (
                    <button
                      className="q"
                      disabled={busy}
                      onClick={() => void off(current, "Taken off the list of the team. It is still open.")}
                    >
                      Take it off the team’s list
                    </button>
                  )
                }
              />
            )}
          </div>
          <aside className="side">
            <QuestionList
              planId={plan.id}
              sections={[
                { title: STANDING.new.word, tone: STANDING.new.tone, issues: fresh },
                { title: STANDING.team.word, tone: STANDING.team.tone, issues: withTeam },
              ]}
              places={places}
              currentId={current.id}
              busy={busy || !editable}
              onPick={(issue) => {
                setPicked(issue.id);
                document.getElementById("questions")?.scrollIntoView({ block: "start" });
              }}
              onChanged={review.changed}
            />
          </aside>
        </div>
      )}

      {answers.length > 0 && (
        <>
          <h2 className="gap-above-lg">Answered, and what it changed</h2>
          <Answered
            story={answers}
            busy={busy}
            onUndo={editable ? (entry) => entry.issue_id && void undo(entry.issue_id) : undefined}
          />
        </>
      )}

      {editable && (
        <div className="cols gap-above-lg">
          <div className="main stack">
            <h2 className="flush">Do you know another place yourself?</h2>
            <AddPlace
              planId={plan.id}
              areas={places.filter((p) => p.level === "health_area")}
              sites={places.filter((p) => p.level === "site")}
              villages={places.filter((p) => p.level === "settlement")}
              onChanged={review.changed}
            />
          </div>
          <aside className="side">
            <BuildingsPanel planId={plan.id} editable version={review.version} onChanged={review.changed} />
          </aside>
        </div>
      )}

      <div className="row page-foot">
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "decisions" })}>
          Next: decisions
        </button>
        {toCheck.length > 0 && (
          <span className="muted">
            You can go on while the team checks these. What is still open at the end is listed in the final plan as
            “Still to check on the ground”.
          </span>
        )}
      </div>
    </ReviewFrame>
  );
}

function Badge({ issue }: { issue: Issue }) {
  const { word, tone } = STANDING[standingOf(issue)];
  return <Chip tone={tone}>{word}</Chip>;
}

/** The road and the depot distance count in a vehicle's cost: while they are defaults, say so, and where to fix them. */
function AssumedNote({ fields, plan }: { fields: string[]; plan: Microplan }) {
  if (!fields.length) return null;
  const words = fields.map((f) => (f === "access" ? "the road to the site" : "the distance from the depot"));
  return (
    <p className="note">
      Worked out with the default value for {words.join(" and ")}, not with values from your file. Answer them in{" "}
      <button type="button" className="q" onClick={() => go({ page: "plan", id: plan.id, step: "decisions" })}>
        Decisions
      </button>{" "}
      to make this suggestion exact; it is worked out again then.
    </p>
  );
}

function Advice({ issue, assumed, plan }: { issue: Issue; assumed: string[]; plan: Microplan }) {
  return (
    <>
      <AssumedNote fields={assumed} plan={plan} />
      <AdviceText issue={issue} />
    </>
  );
}

function AdviceText({ issue }: { issue: Issue }) {
  return issue.asked_team_at ? (
    <p>
      The team has this since {when(issue.asked_team_at)}. They find out: <strong>{issue.find_out}</strong> When you
      know it, answer here.
    </p>
  ) : (
    <p>
      To verify on the ground: <strong>{issue.find_out}</strong> If you know it already, answer now.
    </p>
  );
}
