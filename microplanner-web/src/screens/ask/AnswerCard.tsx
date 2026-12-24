// One answer of the assistant, and the change it worked out: the user makes it or leaves it.

import { useState } from "react";
import { api } from "../../api/client";
import type { AssistantAnswer, Microplan, Proposal } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ErrorNote, useAction } from "../../components/ui";
import { inBlocks } from "../../lib/answerText";
import { changeWords } from "../../lib/money";

export function AnswerCard({
  plan,
  question,
  answer,
  isLast,
  onChange,
}: {
  plan: Microplan;
  question: string;
  answer: AssistantAnswer;
  /** An older change was worked out with older numbers: it can't be made any more. */
  isLast: boolean;
  onChange: () => Promise<void>;
}) {
  return (
    <div className="chat-answer rise">
      {inBlocks(answer.text).map((block, index) =>
        block.list ? (
          <ul key={index} className="list">
            {block.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{block.lines.join(" ")}</p>
        ),
      )}
      {answer.proposal && (
        <ProposedChange
          plan={plan}
          question={question}
          proposal={answer.proposal}
          canMake={isLast}
          onChange={onChange}
        />
      )}
      <p className="muted small">
        {answer.looked_at.length > 0 && `Looked at ${answer.looked_at.join(", ")}. `}
        {!answer.by_ai && "Answered without AI."}
      </p>
    </div>
  );
}

function ProposedChange({
  plan,
  question,
  proposal,
  canMake,
  onChange,
}: {
  plan: Microplan;
  question: string;
  proposal: Proposal;
  canMake: boolean;
  onChange: () => Promise<void>;
}) {
  const currency = useCurrency();
  const [decided, setDecided] = useState<"made" | "left" | null>(null);
  const action = useAction();
  const lines = changeWords(proposal.totals, currency);

  const make = async () => {
    const done = await action.run(() => api.applyRates(plan.id, proposal.changes, question));
    if (!done) return;
    setDecided("made");
    await onChange();
  };

  return (
    <div className={`note ${decided === "made" ? "ok" : "info"}`} role="group" aria-label="The change">
      <strong>{proposal.what}</strong>
      <ul className="list">
        {lines.length ? lines.map((l) => <li key={l}>{l}</li>) : <li>The totals of the plan stay the same.</li>}
      </ul>
      <ErrorNote error={action.error} />
      {decided === "made" && <p className="flush">Done. Your plan has these numbers now.</p>}
      {decided === "left" && <p className="flush">Left as it was.</p>}
      {!decided && canMake && (
        <div className="row tight gap-above">
          <button className="b" disabled={action.busy} onClick={() => void make()}>
            {action.busy ? "Changing…" : "Make this change"}
          </button>
          <button className="q" disabled={action.busy} onClick={() => setDecided("left")}>
            Leave it
          </button>
        </div>
      )}
    </div>
  );
}
