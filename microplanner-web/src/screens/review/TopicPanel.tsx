// One topic: why it matters, one answer for all of it, and its questions as rows. A question opens on its own when it
// needs a map, a number, or a closer look.

import { useState } from "react";
import { api } from "../../api/client";
import type { Issue, Microplan } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, useAction } from "../../components/ui";
import { Working } from "../../components/Working";
import { answerWords } from "../../lib/questions";
import { reasonOf } from "../../lib/reasons";
import { canAnswerTogether, fineWords, type Topic } from "../../lib/topics";
import { readFix } from "../../lib/issues";
import { plural } from "../../labels";
import type { Review } from "../decisions/useReview";
import { ShowMore, useShown } from "../plan/Filters";
import type { PlanData } from "../plan/planData";
import { OneQuestion } from "./OneQuestion";
import { questionTitle, TopicRows } from "./TopicRows";

const ROWS = 15;

export interface TopicPanelProps {
  plan: Microplan;
  topic: Topic;
  data: PlanData;
  review: Review;
  issueId: string | null;
  onPickIssue: (id: string | null) => void;
  onUndo: (issueId: string) => Promise<void>;
  /** The next topic with something to answer. */
  next: { title: string; go: () => void } | null;
  onFinish: () => void;
}

export function TopicPanel(props: TopicPanelProps) {
  const { plan, topic, data, review, issueId, onPickIssue, onUndo, next, onFinish } = props;
  const { editable, busy } = review;
  const [shown, more] = useShown(ROWS, topic.id);
  const first = topic.open[0] ?? topic.answered[0];
  const picked = topic.open.find((i) => i.id === issueId) ?? (topic.open.length === 1 ? topic.open[0] : undefined);
  if (!first) return null;

  return (
    <section className="topic" aria-label={topic.title}>
      {picked && editable ? (
        <>
          {topic.open.length > 1 && (
            <button className="q" onClick={() => onPickIssue(null)}>
              ← All {topic.open.length} questions of this topic
            </button>
          )}
          <OneQuestion key={picked.id} plan={plan} issue={picked} data={data} review={review} onUndo={onUndo} />
        </>
      ) : (
        <div className="c pad">
          <h2>{topic.title}</h2>
          {topic.open.length > 0 ? (
            <>
              <p>{reasonOf(first, review.credit).matters}</p>
              {editable && <Together plan={plan} topic={topic} data={data} review={review} />}
              <TopicRows
                issues={topic.open.slice(0, shown)}
                places={data.places}
                busy={busy || !editable}
                onDecide={(issue, decision) => void review.decide(issue, decision)}
                onOpen={(issue) => onPickIssue(issue.id)}
              />
              <div className="gap-above">
                <ShowMore shown={shown} total={topic.open.length} onMore={more} noun="question" />
              </div>
            </>
          ) : (
            <div className="note ok row">
              <strong className="grow">This topic is done.</strong>
              <button className="b" onClick={next ? next.go : onFinish}>
                {next ? `Next: ${next.title}` : "Finish the plan"}
              </button>
            </div>
          )}
        </div>
      )}
      {topic.answered.length > 0 && <Answers {...props} />}
    </section>
  );
}

function Answers({ topic, data, review, onUndo }: TopicPanelProps) {
  const [shown, more] = useShown(ROWS, topic.id);
  const canUndo = (issue: Issue) => review.editable && data.story.some((e) => e.issue_id === issue.id && e.can_undo);
  return (
    <div className="c pad gap-above">
      <h3>Answered</h3>
      <ul className="answers">
        {topic.answered.slice(0, shown).map((issue) => (
          <li key={issue.id} className="divided row tight">
            <span className="grow">
              {questionTitle(issue, data.places)}{" "}
              <strong className="block">{answerWords(issue, data.places) || "Checked"}</strong>
            </span>
            {canUndo(issue) && (
              <button className="q small" disabled={review.busy} onClick={() => void onUndo(issue.id)}>
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
      <ShowMore shown={shown} total={topic.answered.length} onMore={more} noun="answer" />
    </div>
  );
}

/** One answer for every open question of the topic. */
function Together({ plan, topic, data, review }: { plan: Microplan; topic: Topic; data: PlanData; review: Review }) {
  const [asking, setAsking] = useState<"accepted" | "rejected" | null>(null);
  const action = useAction();
  const can = canAnswerTogether(topic, data.issues);
  const count = topic.open.length;
  const fresh = topic.group === "field" ? topic.open.filter((i) => i.asked_team_at === null) : [];
  const changes = topic.open.some((i) => readFix(i) !== null);
  const busy = review.busy || action.busy;

  const decide = async (decision: "accepted" | "rejected", note?: string) => {
    const result = await action.run(() => api.decideAll(plan.id, topic.rule, decision, note));
    if (!result) return;
    setAsking(null);
    const word = !changes ? "checked" : decision === "accepted" ? "yes" : "no";
    await review.changed(`${topic.title}: ${word}, ${plural(result.decided, "question")} answered.`);
  };
  const askTeam = async () => {
    const ids = fresh.map((i) => i.id);
    const asked = await action.run(() => api.askTeam(plan.id, ids));
    if (asked)
      await review.changed(`${plural(asked.asked, "question")} now with the field team. Nothing in the plan changed.`);
  };

  if (!can.yes && !can.no && fresh.length < 2) return null;
  return (
    <div className="spaced">
      {asking === "accepted" ? (
        <div className="note rise">
          <strong>This changes the plan.</strong> Say yes to all {plural(count, "question")}?
          <div className="row tight gap-above">
            <button className="b" disabled={busy} onClick={() => void decide("accepted")}>
              Yes to all {count}
            </button>
            <button className="q" onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : asking === "rejected" ? (
        <ReasonForm
          optional
          placeholder="Why not? (optional, helps the next planner)"
          submitLabel={`No to all ${count}`}
          busy={busy}
          onSubmit={(note) => decide("rejected", note)}
          onCancel={() => setAsking(null)}
        />
      ) : (
        <div className="row tight">
          {fresh.length > 1 && (
            <button className="b" disabled={busy} onClick={() => void askTeam()}>
              Ask the field team about all {fresh.length}
            </button>
          )}
          {can.yes && (
            <button
              className={fresh.length > 1 ? "s" : "b"}
              disabled={busy}
              onClick={() => (changes ? setAsking("accepted") : void decide("accepted"))}
            >
              {changes ? `Yes to all ${count}` : fineWords(topic.rule, count)}
            </button>
          )}
          {can.no && (
            <button className="s" disabled={busy} onClick={() => setAsking("rejected")}>
              No to all
            </button>
          )}
        </div>
      )}
      {action.busy && (
        <div className="gap-above">
          <Working
            title={`Saving ${plural(count, "answer")}…`}
            detail="The plan is worked out again. On a large plan this can take a while; you can stay on this page."
          />
        </div>
      )}
      <ErrorNote error={action.error} />
    </div>
  );
}
