// Changes the assistant worked out together, with what they do to the plan. The user makes them, and can take them back.

import type { Proposal } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ErrorNote, useAction } from "../../components/ui";
import { offerState, proposalWords, splitTotals } from "../../lib/chat";
import { changeWords } from "../../lib/money";
import type { Conversation } from "./useConversation";

export function ProposalCard({
  id,
  question,
  proposal,
  basis,
  canChange,
  conversation,
}: {
  id: string;
  question: string;
  proposal: Proposal;
  basis: string[];
  canChange: boolean;
  conversation: Conversation;
}) {
  const currency = useCurrency();
  const action = useAction();
  const state = offerState(id, basis, conversation.decisions);
  const isInPlan = state === "made" || state === "kept";
  const words = proposalWords(proposal, currency);
  const { main, rest } = splitTotals((isInPlan && conversation.realTotals[id]) || proposal.totals);

  const make = () => action.run(() => conversation.make(id, question, proposal));
  const undo = () => action.run(() => conversation.undo(id, proposal));

  return (
    <div className={`note ${isInPlan ? "ok" : "info"}`} role="group" aria-label={words.join("; ")}>
      {words.map((line) => (
        <strong key={line} className="chat-change">
          {line}
        </strong>
      ))}
      {main.length ? (
        <Lines lines={changeWords(main, currency)} />
      ) : (
        <p className="flush">The totals of the plan stay the same.</p>
      )}
      {rest.length > 0 && (
        <details className="fold">
          <summary>Other totals</summary>
          <Lines lines={changeWords(rest, currency)} />
        </details>
      )}
      <ErrorNote error={action.error} />
      <p className="flush" role="status">
        {isInPlan && "Done. Your plan has these numbers now."}
        {state === "outdated" && "The plan has changed since. Ask again to see this with its new numbers."}
        {!isInPlan && conversation.decisions.undone.includes(id) && "Taken back."}
      </p>
      {canChange && state === "open" && (
        <button className="b gap-above" disabled={action.busy} onClick={() => void make()}>
          {action.busy ? "Changing…" : "Make this change"}
        </button>
      )}
      {canChange && state === "made" && (
        <button className="s small gap-above" disabled={action.busy} onClick={() => void undo()}>
          {action.busy ? "Taking it back…" : "Undo"}
        </button>
      )}
    </div>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="list">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
