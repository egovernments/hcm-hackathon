import { useState } from "react";
import { collectApi } from "../../api/collect";
import type { CollectArea } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { Chip, ErrorNote, Spinner, useLoad } from "../../components/ui";
import { STATES } from "../../lib/collect";
import { when } from "../../labels";
import { AnswerTable } from "../fill/AnswerTable";
import { Decide } from "./Decide";
import { WhatStandsOut } from "./WhatStandsOut";

interface Props {
  plan: Microplan;
  area: CollectArea;
  onBack: () => void;
  onChange: () => Promise<void>;
}

/** The answer of one health area: read it, and accept it or send it back. */
export function AnswerReview({ plan, area, onBack, onChange }: Props) {
  const loaded = useLoad(
    () => collectApi.answer(plan.id, area.id),
    [plan.id, area.id],
    `${area.state} ${area.submitted_at}`,
  );
  const [chosen, setChosen] = useState<number | null>(null); // a round; null: the newest
  const answer = loaded.data;
  const newest = answer?.rounds.reduce((a, b) => (b.round > a.round ? b : a), answer.rounds[0]!);
  const round = answer?.rounds.find((r) => r.round === chosen) ?? newest;
  const toDecide = round === newest && area.state === "submitted" && plan.status !== "final";
  return (
    <>
      <button className="q" onClick={onBack}>
        ← All answers
      </button>
      <div className="row page-head">
        <div className="grow">
          <h1>{area.boundary_name}</h1>
          <p className="flush muted">
            {area.person_name}
            {round?.submitted_at && <>, sent {when(round.submitted_at)}</>}
          </p>
        </div>
        <Chip tone={STATES[area.state].tone}>{STATES[area.state].text}</Chip>
      </div>
      <ErrorNote error={loaded.error} />
      {!answer && !loaded.error && <Spinner label="Loading the answer…" />}
      {answer && !round && <p className="note">Nothing is sent yet.</p>}
      {answer && round && (
        <>
          {answer.rounds.length > 1 && (
            <div className="tabs" aria-label="Every time it was sent">
              {answer.rounds.map((r) => (
                <button key={r.round} aria-pressed={r.round === round.round} onClick={() => setChosen(r.round)}>
                  {r.round === 1 ? "First answer" : `Answer ${r.round}`}
                </button>
              ))}
            </div>
          )}
          {round.decision === "sent_back" && (
            <p className="note">
              <strong>You sent it back:</strong> {round.comment}
            </p>
          )}
          {toDecide && <WhatStandsOut {...{ answer, round }} toDecide />}
          {round === newest && <Decide {...{ plan, area, round }} onDone={onChange} />}
          {!toDecide && <WhatStandsOut {...{ answer, round }} toDecide={false} />}
          <div className="c pad form-box gap-above-lg">
            <AnswerTable
              layout={answer.layout}
              villages={answer.villages}
              answers={round.answers}
              warningPercent={answer.warning_percent}
              withLast
            />
          </div>
        </>
      )}
    </>
  );
}
