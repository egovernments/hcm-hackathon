// One question: what is asked, why, what each answer does, and the buttons. The words are in lib/questions.ts.

import { useMemo, useState } from "react";
import type { EditFix, Issue, Location, Outline } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip } from "../../components/ui";
import { canEdit, closesByItself, readFix, type Decision } from "../../lib/issues";
import {
  asksForPeople,
  changedByHand,
  importance,
  IMPORTANCE_TONE,
  IMPORTANCE_WORDS,
  questionOf,
  spotOf,
} from "../../lib/questions";
import { EditFixForm } from "./EditFixForm";
import { PlanMap } from "../plan/PlanMap";
import { Impact } from "./Impact";

export interface QuestionCardProps {
  planId: string;
  issue: Issue;
  places: Location[];
  outlines: Outline[];
  vehicles: string[];
  busy: boolean;
  onDecide: (decision: Decision, note?: string, edit?: EditFix) => Promise<void>;
  /** Show the sites and villages, for a question that is put right there. */
  onByHand: () => void;
  /** Leave it for later. Empty: it is the only one. */
  onSkip?: () => void;
}

export function QuestionCard({
  planId,
  issue,
  places,
  outlines,
  vehicles,
  busy,
  onDecide,
  onByHand,
  onSkip,
}: QuestionCardProps) {
  const [mode, setMode] = useState<"no" | "edit" | null>(null);
  const q = useMemo(() => questionOf(issue, places), [issue, places]);
  const spot = useMemo(() => spotOf(issue, places), [issue, places]);
  const fix = readFix(issue);
  const selfClosing = closesByItself(issue.rule);
  const askPeople = asksForPeople(issue);
  const level = importance(issue);

  return (
    <div className="c pad rise question">
      <Chip tone={IMPORTANCE_TONE[level]}>{IMPORTANCE_WORDS[level]}</Chip>
      <h2 className="gap-above">{q.ask}</h2>
      <p>{q.why}</p>
      {spot && <PlanMap places={places} outlines={outlines} points={null} height={300} spot={spot} />}
      {fix && !askPeople && !selfClosing && <Impact planId={planId} issueId={issue.id} no="Nothing changes." />}
      {selfClosing ? (
        <p className="note flush">{selfClosing}</p>
      ) : mode === "edit" && fix ? (
        <EditFixForm
          fix={fix}
          sites={places.filter((p) => p.level === "site")}
          villages={places.filter((p) => p.level === "settlement")}
          vehicles={vehicles}
          busy={busy}
          onCancel={() => setMode(null)}
          onSave={(edit, why) => onDecide("edited", why, edit)}
        />
      ) : mode === "no" ? (
        <ReasonForm
          optional
          placeholder="Why not? (optional, helps the next planner)"
          submitLabel={q.no}
          busy={busy}
          onSubmit={(why) => onDecide("rejected", why)}
          onCancel={() => setMode(null)}
        />
      ) : (
        <div className="row">
          {changedByHand(issue) && (
            <button className="b" onClick={onByHand}>
              Show the sites and villages
            </button>
          )}
          <button
            className={changedByHand(issue) ? "s" : "b"}
            disabled={busy}
            onClick={() => (askPeople ? setMode("edit") : void onDecide("accepted"))}
          >
            {askPeople ? "Yes: say how many people" : q.yes}
          </button>
          {!q.onlyNote && (
            <button className="s" disabled={busy} onClick={() => setMode("no")}>
              {q.no}
            </button>
          )}
          {canEdit(fix) && !askPeople && (
            <button className="q" disabled={busy} onClick={() => setMode("edit")}>
              Something else…
            </button>
          )}
          {onSkip && (
            <button className="q" disabled={busy} onClick={onSkip}>
              Decide later
            </button>
          )}
        </div>
      )}
      {selfClosing && onSkip && (
        <button className="q" onClick={onSkip}>
          Next question
        </button>
      )}
    </div>
  );
}
