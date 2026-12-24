// "Review": every question of the plan, by topic. A topic is answered as a whole or place by place; what somebody has
// to look at on the ground goes to the field team. Nothing here has to be answered, except what stops the plan.

import { useState } from "react";
import type { Microplan } from "../../api/types";
import { ErrorNote, Spinner } from "../../components/ui";
import { openTopics, topicsOf } from "../../lib/topics";
import { plural } from "../../labels";
import { go } from "../../route";
import { Answered } from "../decisions/Answered";
import { OwnChanges } from "../decisions/OwnChanges";
import { LastChange, ReadOnlyNote, ReviewFrame } from "../decisions/ReviewFrame";
import { useReview } from "../decisions/useReview";
import { BuildingsPanel } from "../plan/Buildings";
import { TopicList } from "./TopicList";
import { TopicPanel } from "./TopicPanel";

export function Review({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const review = useReview(plan, onChange);
  const [topicId, setTopicId] = useState<string | null>(null);
  const [issueId, setIssueId] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const { data, editable, busy } = review;

  if (!data) return review.error ? <ErrorNote error={review.error} /> : <Spinner label="Loading the questions…" />;
  const topics = topicsOf(data.issues);
  const open = openTopics(topics);
  const questions = open.reduce((n, t) => n + t.open.length, 0);
  const must = open.filter((t) => t.must).length;
  // A picked topic stays on the screen when its last question is answered, so that the answer can be seen and undone.
  // A question taken back may belong to another topic now (the desk, not the team): then the question is followed.
  const current =
    topics.find((t) => t.id === topicId) ??
    topics.find((t) => t.open.some((i) => i.id === issueId)) ??
    open[0] ??
    topics[0];
  if (current && current.id !== topicId) setTopicId(current.id);
  const next = open.find((t) => t.id !== current?.id);

  const pickTopic = (id: string) => {
    setTopicId(id);
    setIssueId(null);
    document.getElementById("questions")?.scrollIntoView({ block: "start" });
  };
  const undo = async (id: string) => {
    if (!(await review.undo(id))) return;
    setTopicId(null);
    setIssueId(id);
  };
  const finish = () => go({ page: "plan", id: plan.id, step: "finish" });

  return (
    <ReviewFrame review={review} data={data}>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">
            {open.length ? `${plural(open.length, "topic")} to look at` : "Everything is reviewed"}
          </h1>
          <p className="lead flush">
            {open.length
              ? `${plural(questions, "question")} in ${plural(open.length, "topic")}. ` +
                (must
                  ? `${plural(must, "topic")} must be answered before the plan can be final.`
                  : "None of them stops the plan.")
              : "You can still change an answer. Next: finish the plan."}
          </p>
        </div>
        <button className={open.length ? "s" : "b"} onClick={finish}>
          Finish the plan
        </button>
      </div>
      {!editable && <ReadOnlyNote plan={plan} />}
      <LastChange review={review} data={data} onUndo={(id) => void undo(id)} />

      {current && (
        <div className="review" id="questions">
          <TopicList topics={topics} currentId={current.id} onPick={pickTopic} />
          <TopicPanel
            key={current.id}
            plan={plan}
            topic={current}
            data={data}
            review={review}
            issueId={issueId}
            onPickIssue={setIssueId}
            onUndo={undo}
            next={next ? { title: next.title, go: () => pickTopic(next.id) } : null}
            onFinish={finish}
          />
        </div>
      )}

      {data.story.length > 0 && (
        <details className="c fold gap-above-lg">
          <summary>Your answers and what they changed ({data.story.length})</summary>
          <Answered
            story={data.story}
            busy={busy}
            onUndo={editable ? (entry) => entry.issue_id && void undo(entry.issue_id) : undefined}
          />
        </details>
      )}

      {editable && (
        <div className="gap-above-lg" id="own">
          <button className="q" aria-expanded={own} onClick={() => setOwn(!own)}>
            {own ? "Hide sites, rates and own files" : "Change something else: sites, rates and own files"}
          </button>
          {own && (
            <div className="stack gap-above">
              <OwnChanges planId={plan.id} data={data} version={review.version} onChanged={review.changed} />
              <BuildingsPanel planId={plan.id} editable version={review.version} onChanged={review.changed} />
            </div>
          )}
        </div>
      )}
    </ReviewFrame>
  );
}
