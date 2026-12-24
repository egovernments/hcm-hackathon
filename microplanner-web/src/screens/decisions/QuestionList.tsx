// All open questions in sections, by kind: jump to one, or give one answer to a whole kind. The current one is in
// QuestionCard.

import { useState } from "react";
import { api } from "../../api/client";
import type { Issue, Location } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip, ErrorNote, useAction } from "../../components/ui";
import { Working } from "../../components/Working";
import { matches } from "../../lib/filters";
import { canAcceptAll, canRejectAll, changesTotals, groupByRule, ruleLabel, type IssueGroup } from "../../lib/issues";
import { questionOf } from "../../lib/questions";
import { plural, type Tone } from "../../labels";
import { ShowMore, useShown } from "../plan/Filters";

const SEARCH_FROM = 8; // fewer questions need no search

export interface Section {
  title: string;
  tone: Tone;
  issues: Issue[];
}

export interface QuestionListProps {
  planId: string;
  sections: Section[];
  places: Location[];
  currentId: string | null;
  busy: boolean;
  onPick: (issue: Issue) => void;
  /** After a whole kind was answered. */
  onChanged: (what: string) => Promise<void>;
}

export function QuestionList(props: QuestionListProps) {
  const [query, setQuery] = useState("");
  const all = props.sections.flatMap((s) => s.issues);
  const isFound = (i: Issue) => matches(`${questionOf(i, props.places).ask} ${i.message}`, query);
  return (
    <div className="stack">
      {all.length > SEARCH_FROM && (
        <input
          className="i"
          type="search"
          aria-label="Find a question"
          placeholder="Find a question, e.g. a village"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {!all.some(isFound) && <p className="muted small flush">Nothing matches.</p>}
      {props.sections.map(({ title, tone, issues }) => {
        const groups = groupByRule(issues.filter(isFound));
        if (!groups.length) return null;
        return (
          <section key={title} className="stack tight" aria-label={title}>
            <div>
              <Chip tone={tone}>{title}</Chip>
            </div>
            {groups.map((group) => (
              <Kind key={group.rule} group={group} searching={query !== ""} all={all} {...props} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Kind({
  group,
  planId,
  all: issues,
  places,
  currentId,
  busy,
  searching,
  onPick,
  onChanged,
}: Omit<QuestionListProps, "sections"> & { group: IssueGroup; all: Issue[]; searching: boolean }) {
  const [asking, setAsking] = useState<"accepted" | "rejected" | null>(null);
  const [shown, more] = useShown(5, group.rule);
  const action = useAction();
  const label = ruleLabel(group.rule);
  // One answer goes to every open question of the kind, so it is offered only when all of them are on the screen.
  const all = issues.filter((i) => i.rule === group.rule).length;
  const whole = !searching && all === group.issues.length && all > 1;

  const decideAll = async (decision: "accepted" | "rejected", note?: string) => {
    const result = await action.run(() => api.decideAll(planId, group.rule, decision, note));
    if (!result) return;
    setAsking(null);
    await onChanged(`${label}: ${decision === "accepted" ? "yes" : "no"} to ${plural(result.decided, "question")}`);
  };

  return (
    <div className="c issue-group">
      {group.issues.length > 1 && (
        <strong>
          {label} <span className="muted light">({group.issues.length})</span>
        </strong>
      )}
      <ul className="questions">
        {group.issues.slice(0, shown).map((issue) => (
          <li key={issue.id}>
            <button
              className="q small"
              aria-current={issue.id === currentId ? "true" : undefined}
              onClick={() => onPick(issue)}
            >
              {questionOf(issue, places).ask}
            </button>
          </li>
        ))}
      </ul>
      <ShowMore shown={shown} total={group.issues.length} onMore={more} noun="question" />
      {whole && !asking && (
        <div className="row tight gap-above">
          {canAcceptAll(group) && (
            <button
              className="s small"
              disabled={busy || action.busy}
              onClick={() => (changesTotals(group.rule) ? setAsking("accepted") : void decideAll("accepted"))}
            >
              Yes to all {all}
            </button>
          )}
          {canRejectAll(group) && group.issues.some((i) => i.suggested_fix) && (
            <button className="q small" disabled={busy || action.busy} onClick={() => setAsking("rejected")}>
              No to all
            </button>
          )}
        </div>
      )}
      {asking === "accepted" && (
        <div className="note gap-above rise">
          <strong>This changes the totals of the plan.</strong> Say yes to all {plural(all, "question")}?
          <div className="row tight gap-above">
            <button className="b" disabled={action.busy} onClick={() => void decideAll("accepted")}>
              Yes to all {all}
            </button>
            <button className="q" onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {asking === "rejected" && (
        <div className="gap-above">
          <ReasonForm
            optional
            placeholder="Why not? (optional, helps the next planner)"
            submitLabel={`No to all ${all}`}
            busy={action.busy}
            onSubmit={(note) => decideAll("rejected", note)}
            onCancel={() => setAsking(null)}
          />
        </div>
      )}
      {action.busy && (
        <div className="gap-above">
          <Working
            title={`Answering ${plural(all, "question")}…`}
            detail="Each answer is saved with its history and the plan is worked out again. With buildings on, this can take a few seconds per question; you can stay on this page."
          />
        </div>
      )}
      <ErrorNote error={action.error} />
    </div>
  );
}
