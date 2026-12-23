// Step 6, "Decisions": first the plan next to other sources, then one question at a time. Each question says what
// the answer would change, each answer says what it changed, and can be taken back.

import { useState } from "react";
import { api } from "../../api/client";
import type { EditFix, Issue, Microplan, StoryEntry, Total } from "../../api/types";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import type { Decision } from "../../lib/issues";
import { importance, inOrder } from "../../lib/questions";
import { plural } from "../../labels";
import { go } from "../../route";
import { usePlanData } from "../plan/planData";
import { BeforeAfter } from "../plan/Totals";
import { Answered } from "./Answered";
import { ComparisonCard } from "./ComparisonCard";
import { OwnChanges } from "./OwnChanges";
import { QuestionCard } from "./QuestionCard";
import { QuestionList } from "./QuestionList";

/** What the last click did, until the next one. */
interface Saved {
  what: string;
  before: Total[];
  /** The question to open again with Undo. */
  issueId: string | null;
}

const SAVED: Record<Decision, string> = {
  accepted: "Saved: yes.",
  edited: "Saved with your values.",
  rejected: "Saved: no. Nothing changed.",
};

export function Decisions({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const { data, error, refresh } = usePlanData(plan.id);
  const outlines = useLoad(() => api.outlines(plan.id), [plan.id]);
  const action = useAction();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [version, setVersion] = useState(0); // counts changes, so the comparison and side panels load again
  const [picked, setPicked] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [own, setOwn] = useState(false);

  if (!data) return error ? <ErrorNote error={error} /> : <Spinner label="Loading the questions…" />;
  const { summary, places, issues, story, dashboard, vehicles } = data;
  const editable = summary.status === "issue_review" && summary.is_current;
  const open = inOrder(issues.filter((i) => i.status === "open"));
  const answered = issues.filter((i) => i.status !== "open" && i.decided_by !== "engine").length;
  const waiting = [
    ...open.filter((i) => !later.includes(i.id)),
    ...later.flatMap((id) => open.filter((i) => i.id === id)),
  ];
  const current = open.find((i) => i.id === picked) ?? waiting[0];
  const must = open.filter((i) => importance(i) === "must").length;

  const changed = async (what: string, issueId: string | null = null) => {
    // First the new numbers, then the note about them: it compares the two.
    await refresh();
    setSaved({ what, before: summary.totals, issueId });
    setPicked(null);
    setVersion((v) => v + 1);
    await onChange();
  };

  const decide = async (issue: Issue, decision: Decision, note?: string, edit?: EditFix) => {
    await action.run(async () => {
      await api.decideIssue(plan.id, issue.id, decision, note, edit);
      await changed(issue.suggested_fix ? SAVED[decision] : "Saved. Nothing changed.", issue.id);
    });
  };

  const undo = async (issueId: string) => {
    await action.run(async () => {
      await api.undoDecision(plan.id, issueId);
      await changed("Taken back. The question is open again.");
      setPicked(issueId);
    });
  };

  const canUndo = (id: string | null) => id !== null && story.some((e: StoryEntry) => e.issue_id === id && e.can_undo);

  return (
    <>
      <h1 className="big">
        {open.length ? `${plural(open.length, "question")} for you` : "Every question is answered ✓"}
      </h1>
      <p className="lead">
        First see how close the plan is to other counts. Then answer the questions, one at a time. You can take back any
        answer.
      </p>
      {!editable && (
        <div className="note info spaced">
          {plan.status === "final" ? (
            <strong>This plan is final. To change it, open it again on the Final plan page.</strong>
          ) : (
            <>
              <strong>The files changed since this plan was made.</strong>{" "}
              <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
                Make it again
              </button>
            </>
          )}
        </div>
      )}

      <ComparisonCard planId={plan.id} dashboard={dashboard} version={version} />

      <h2 className="gap-above-lg" id="questions">
        Questions
      </h2>
      <ErrorNote error={action.error ?? error} />
      {saved && (
        <div className="note ok rise spaced" role="status">
          <div className="row">
            <strong className="grow">{saved.what}</strong>
            {editable && canUndo(saved.issueId) && (
              <button className="s" disabled={action.busy} onClick={() => saved.issueId && void undo(saved.issueId)}>
                Undo
              </button>
            )}
          </div>
          <BeforeAfter before={saved.before} after={summary.totals} />
        </div>
      )}

      {answered + open.length > 0 && (
        <div className="spaced">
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
              outlines={outlines.data ?? []}
              vehicles={vehicles}
              busy={action.busy}
              onDecide={(decision, note, edit) => decide(current, decision, note, edit)}
              onByHand={() => {
                setOwn(true);
                document.getElementById("own")?.scrollIntoView({ block: "start" });
              }}
              onSkip={
                open.length > 1
                  ? () => {
                      setLater([...later.filter((id) => id !== current.id), current.id]);
                      setPicked(null);
                    }
                  : undefined
              }
            />
          </div>
          <aside className="side">
            <QuestionList
              planId={plan.id}
              issues={open}
              places={places}
              currentId={current.id}
              busy={action.busy}
              onPick={(issue) => {
                setPicked(issue.id);
                document.getElementById("questions")?.scrollIntoView({ block: "start" });
              }}
              onChanged={changed}
            />
          </aside>
        </div>
      ) : (
        !open.length && <p className="note ok">There is nothing open. You can go on to the final check.</p>
      )}

      {story.length > 0 && (
        <>
          <h2 className="gap-above-lg">Your answers and what they changed</h2>
          <Answered
            story={story}
            busy={action.busy}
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
          {own && <OwnChanges planId={plan.id} data={data} version={version} onChanged={changed} />}
        </>
      )}

      <div className="row page-foot">
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "check" })}>
          Next: final check
        </button>
        {open.length > 0 && (
          <span className="muted">
            {must > 0
              ? `${plural(must, "question")} must be decided first, or the check will not pass.`
              : `${plural(open.length, "question")} still open. None of them stops the plan.`}
          </span>
        )}
      </div>
    </>
  );
}
