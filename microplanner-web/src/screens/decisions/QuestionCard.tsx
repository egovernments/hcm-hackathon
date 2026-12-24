// One question, always in the same five parts: what we found, how we know, why it matters, the map, and what the
// user can do. The words are in lib/questions.ts and lib/reasons.ts. "Decisions" and "Suggestions" both use it;
// they differ in the buttons.

import { useContext, useMemo, useState, type ReactNode } from "react";
import type { Answer, Issue, Location } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip } from "../../components/ui";
import { canEdit, closesByItself, otherWords, readFix, type Decision } from "../../lib/issues";
import { asksForPeople, changedByHand, questionOf, spotOf, type Question } from "../../lib/questions";
import { mapWords, reasonOf } from "../../lib/reasons";
import { ByHand } from "./ByHand";
import { EditFixForm } from "./EditFixForm";
import { Impact } from "./Impact";
import { SpotMap } from "./SpotMap";
import { TransportOptions } from "./TransportOptions";
import { BuildingsCredit } from "./buildingsCredit";

export type Mode = "no" | "edit" | "ask" | null;

export interface QuestionCardProps {
  planId: string;
  issue: Issue;
  places: Location[];
  vehicles: string[];
  busy: boolean;
  onDecide: (decision: Decision, answer?: Answer) => Promise<void>;
  /** Something was entered inside the question. */
  onChanged: (what: string) => Promise<void>;
  /** At the top: how important it is, or where it stands. */
  badge: ReactNode;
  /** Above the buttons. */
  advice?: ReactNode;
  /** The buttons next to yes and no. */
  more?: (setMode: (mode: Mode) => void) => ReactNode;
  /** A button before yes and no, which makes "yes" a second choice. */
  first?: ReactNode;
}

export function QuestionCard(props: QuestionCardProps) {
  const { planId, issue, places, vehicles, busy, onDecide, onChanged, badge, advice, more, first } = props;
  const [mode, setMode] = useState<Mode>(null);
  const credit = useContext(BuildingsCredit);
  const q = useMemo(() => questionOf(issue, places), [issue, places]);
  const spot = useMemo(() => spotOf(issue, places), [issue, places]);
  const reason = reasonOf(issue, credit);
  const fix = readFix(issue);
  const selfClosing = closesByItself(issue.rule);
  const askPeople = asksForPeople(issue);
  const byHand = changedByHand(issue);

  return (
    <div className="c pad rise question">
      <div className="row tight">
        {badge}
        {reason.estimate && <Chip tone="amber">An estimate, not a count</Chip>}
      </div>
      <h2 className="gap-above">{q.ask}</h2>
      <dl className="facts">
        <dt>What we found</dt>
        <dd>{q.found}</dd>
        <dt>How we know</dt>
        <dd>{reason.source}</dd>
        <dt>Why it matters</dt>
        <dd>{reason.matters}</dd>
      </dl>
      {mode !== "edit" && <SpotMap planId={planId} issue={issue} places={places} spot={spot} />}
      <h3>What you can do</h3>
      {advice}
      {byHand && (
        <ByHand
          planId={planId}
          issue={issue}
          places={places}
          vehicles={vehicles}
          reason={q.ask}
          onChanged={onChanged}
        />
      )}
      {fix && !askPeople && !selfClosing && <Impact planId={planId} issueId={issue.id} no={reason.loss} />}
      {issue.rule === "transport_suggestion" && fix && mode === null && (
        <TransportOptions planId={planId} issue={issue} onDecide={onDecide} />
      )}
      {selfClosing ? (
        <p className="note flush">{selfClosing}</p>
      ) : mode === "edit" && fix ? (
        <EditFixForm
          fix={fix}
          sites={places.filter((p) => p.level === "site")}
          villages={places.filter((p) => p.level === "settlement")}
          vehicles={vehicles}
          busy={busy}
          near={spot}
          nearLabel={mapWords(issue.rule).ring}
          onCancel={() => setMode(null)}
          onSave={(edit, note) => onDecide("edited", { note, edit })}
        />
      ) : mode === "no" ? (
        <ReasonForm
          optional
          placeholder="Why not? (optional, helps the next planner)"
          submitLabel={q.no}
          busy={busy}
          onSubmit={(note) => onDecide("rejected", { note })}
          onCancel={() => setMode(null)}
        />
      ) : mode === "ask" ? (
        <ForNow q={q} canSayYes={!askPeople} busy={busy} onDecide={onDecide} onCancel={() => setMode(null)} />
      ) : (
        <div className="row">
          {first}
          <button
            className={byHand || first ? "s" : "b"}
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
          {fix && canEdit(fix) && !askPeople && (
            <button className="q" disabled={busy} onClick={() => setMode("edit")}>
              {otherWords(fix)}
            </button>
          )}
          {more?.(setMode)}
        </div>
      )}
    </div>
  );
}

/** The user does not know: the plan takes one of the answers for now, and the field team checks it. */
function ForNow({
  q,
  canSayYes,
  busy,
  onDecide,
  onCancel,
}: {
  q: Question;
  canSayYes: boolean;
  busy: boolean;
  onDecide: QuestionCardProps["onDecide"];
  onCancel: () => void;
}) {
  return (
    <div className="note info flush rise">
      <strong>We ask the team to check it. What should the plan use until then?</strong>
      <p className="small">
        You find it again in “Suggestions”, in the list for the team. When they know more, you change it there.
      </p>
      <div className="row tight">
        {canSayYes && (
          <button className="s" disabled={busy} onClick={() => void onDecide("accepted", { askTeam: true })}>
            For now: {q.yes}
          </button>
        )}
        {!q.onlyNote && (
          <button className="s" disabled={busy} onClick={() => void onDecide("rejected", { askTeam: true })}>
            For now: {q.no}
          </button>
        )}
        <button className="q" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
