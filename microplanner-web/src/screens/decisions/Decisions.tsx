// Step 7, "Decisions": what the planner can answer at the desk, one question at a time. Each question says what the
// answer would change, each answer says what it changed, and can be taken back. What somebody has to look at first
// is in the next step, "Suggestions".

import { useState } from "react";
import type { Microplan } from "../../api/types";
import { Chip, ErrorNote, Spinner } from "../../components/ui";
import { importance, IMPORTANCE_TONE, IMPORTANCE_WORDS, inOrder, type Importance } from "../../lib/questions";
import { closesByItself } from "../../lib/issues";
import { decisionsOf, stillToCheck } from "../../lib/suggestions";
import { plural } from "../../labels";
import { go } from "../../route";
import { Answered } from "./Answered";
import { OwnChanges } from "./OwnChanges";
import { QuestionCard } from "./QuestionCard";
import { QuestionList } from "./QuestionList";
import { LastChange, ReadOnlyNote, ReviewFrame } from "./ReviewFrame";
import { useReview } from "./useReview";
import { TryButton } from "../try/TryButton";

const LEVELS: Importance[] = ["must", "important", "optional"];

export function Decisions({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const review = useReview(plan, onChange);
  const [picked, setPicked] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [own, setOwn] = useState(false);
  const { data, editable, busy } = review;

  if (!data) return review.error ? <ErrorNote error={review.error} /> : <Spinner label="Loading the questions…" />;
  const { places, vehicles } = data;
  const issues = decisionsOf(data.issues);
  const elsewhere = new Set(data.issues.filter((i) => i.step === "suggestion").map((i) => i.id));
  const story = data.story.filter((e) => e.issue_id === null || !elsewhere.has(e.issue_id));
  const open = inOrder(issues.filter((i) => i.status === "open"));
  const answered = issues.filter((i) => i.status !== "open" && i.decided_by !== "engine").length;
  const waiting = [
    ...open.filter((i) => !later.includes(i.id)),
    ...later.flatMap((id) => open.filter((i) => i.id === id)),
  ];
  const current = open.find((i) => i.id === picked) ?? waiting[0];
  const must = open.filter((i) => importance(i) === "must").length;
  const toCheck = stillToCheck(data.issues).length;

  const undo = async (issueId: string) => {
    if (await review.undo(issueId)) setPicked(issueId);
  };
  const skip = (id: string) => {
    setLater([...later.filter((x) => x !== id), id]);
    setPicked(null);
  };

  return (
    <ReviewFrame review={review} data={data}>
      <div className="row page-head">
        <h1 className="big grow flush">
          {open.length ? `${plural(open.length, "question")} for you` : "Every question is answered ✓"}
        </h1>
        {editable && <TryButton plan={plan} from="decisions" />}
      </div>
      <p className="lead">
        You can answer these now, at your desk. Each one says what we found, how we know it, and what your answer
        changes. Undo takes an answer back.
      </p>
      {!editable && <ReadOnlyNote plan={plan} />}
      <LastChange review={review} data={data} onUndo={(id) => void undo(id)} />

      {answered + open.length > 0 && (
        <div className="spaced" id="questions">
          <div
            className="progress"
            role="progressbar"
            aria-label="Questions answered"
            aria-valuemin={0}
            aria-valuemax={answered + open.length}
            aria-valuenow={answered}
          >
            <div style={{ width: `${(100 * answered) / (answered + open.length)}%` }} />
          </div>
          <span className="muted small">
            {answered} of {answered + open.length} answered
            {must > 0 && ` · ${must} must be decided before the final check`}
          </span>
        </div>
      )}

      {current && editable ? (
        <div className="cols">
          <div className="main">
            <QuestionCard
              key={current.id}
              planId={plan.id}
              issue={current}
              places={places}
              vehicles={vehicles}
              busy={busy}
              onDecide={(decision, answer) => review.decide(current, decision, answer)}
              onChanged={(what) => {
                setPicked(current.id); // the next line of the same question
                return review.changed(what);
              }}
              badge={<Chip tone={IMPORTANCE_TONE[importance(current)]}>{IMPORTANCE_WORDS[importance(current)]}</Chip>}
              more={(setMode) => (
                <button className="q" disabled={busy} onClick={() => setMode("ask")}>
                  Refer to the field team
                </button>
              )}
            />
            <div className="row gap-above">
              {open.length > 1 && (
                <button className="q" disabled={busy} onClick={() => skip(current.id)}>
                  {closesByItself(current.rule) ? "Next question" : "Skip it for now"}
                </button>
              )}
              <span className="muted small">
                {importance(current) === "must"
                  ? "You can skip it now, but the plan cannot become final before you answer it."
                  : "You do not have to answer this one. The plan can become final without it."}
              </span>
            </div>
          </div>
          <aside className="side">
            <QuestionList
              planId={plan.id}
              sections={LEVELS.map((level) => ({
                title: IMPORTANCE_WORDS[level],
                tone: IMPORTANCE_TONE[level],
                issues: open.filter((i) => importance(i) === level),
              }))}
              places={places}
              currentId={current.id}
              busy={busy}
              onPick={(issue) => {
                setPicked(issue.id);
                document.getElementById("questions")?.scrollIntoView({ block: "start" });
              }}
              onChanged={review.changed}
            />
          </aside>
        </div>
      ) : (
        !open.length && (
          <p className="note ok">
            All done here. Next: the final check
            {toCheck ? `; ${plural(toCheck, "suggestion")} still to check on the ground` : ""}.
          </p>
        )
      )}

      {story.length > 0 && (
        <>
          <h2 className="gap-above-lg">Your answers and what they changed</h2>
          <Answered
            story={story}
            busy={busy}
            onUndo={editable ? (entry) => entry.issue_id && void undo(entry.issue_id) : undefined}
          />
        </>
      )}

      {editable && (
        <>
          <div className="row gap-above-lg spaced" id="own">
            <h2 className="grow flush">Change something yourself</h2>
            <button className="s" aria-expanded={own} onClick={() => setOwn(!own)}>
              {own ? "Hide" : "Show sites, rates and own files"}
            </button>
          </div>
          {own && <OwnChanges planId={plan.id} data={data} version={review.version} onChanged={review.changed} />}
        </>
      )}

      <div className="row page-foot">
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "check" })}>
          Next: final check
        </button>
        {open.length > 0 && (
          <span className="muted">
            {must > 0
              ? `${plural(must, "question")} must be decided before the plan can become final.`
              : `${plural(open.length, "question")} still open. None of them stops the plan.`}
          </span>
        )}
      </div>
    </ReviewFrame>
  );
}
