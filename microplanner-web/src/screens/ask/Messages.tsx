// What was asked and answered so far, or some examples to begin with.

import { useEffect, useRef, useState } from "react";
import type { Microplan } from "../../api/types";
import { ErrorNote, Spinner } from "../../components/ui";
import { offerId } from "../../lib/chat";
import { AnswerCard } from "./AnswerCard";
import { ProposalCard } from "./ProposalCard";
import type { Conversation } from "./useConversation";

const QUESTIONS = ["Which areas have the biggest gap?", "What do I still have to decide?", "What does the plan cost?"];
const CHANGE = "Add 10% buffer stock";
/** After this long, people wonder whether anything still happens. */
const LONG_WAIT_MS = 8000;

export function Messages({ plan, conversation }: { plan: Microplan; conversation: Conversation }) {
  const { exchanges, waiting, error, stop } = conversation;
  const lastQuestion = useRef<HTMLParagraphElement>(null);
  const canChange = plan.status === "issue_review";
  const shown = exchanges.length + (waiting === null ? 0 : 1);

  // The question at the top, so its answer is read from the beginning.
  useEffect(() => {
    lastQuestion.current?.scrollIntoView?.({ block: "start" }); // returns a promise in new browsers: not a clean-up
  }, [shown, waiting]);

  if (!shown)
    return (
      <>
        <Start canChange={canChange} onAsk={(question) => void conversation.ask(question)} />
        <ErrorNote error={error} />
      </>
    );
  return (
    <>
      <div role="log" aria-label="Conversation">
        {exchanges.map(({ question, answer, basis }, index) => (
          <div key={index}>
            <p className="chat-question" ref={index === shown - 1 ? lastQuestion : null}>
              {question}
            </p>
            <AnswerCard answer={answer}>
              {answer.proposals.map((proposal, n) => (
                <ProposalCard
                  key={n}
                  id={offerId(index, n)}
                  question={question}
                  proposal={proposal}
                  basis={basis}
                  canChange={canChange}
                  conversation={conversation}
                />
              ))}
            </AnswerCard>
          </div>
        ))}
        {waiting !== null && (
          <p className="chat-question" ref={lastQuestion}>
            {waiting}
          </p>
        )}
      </div>
      {waiting !== null && <Waiting onStop={stop} />}
      <ErrorNote error={error} />
    </>
  );
}

function Start({ canChange, onAsk }: { canChange: boolean; onAsk: (question: string) => void }) {
  return (
    <>
      <p>Ask in your own words, in any language{canChange && ", or say what to change"}.</p>
      <div className="chat-examples" role="group" aria-label="Examples">
        {[...QUESTIONS, ...(canChange ? [CHANGE] : [])].map((example) => (
          <button key={example} className="s small" onClick={() => onAsk(example)}>
            {example}
          </button>
        ))}
      </div>
      <p className="muted small">
        {canChange && "Nothing changes until you confirm it. "}The AI sees the places of this plan and their totals,
        never households, staff or contacts.
      </p>
    </>
  );
}

function Waiting({ onStop }: { onStop: () => void }) {
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLong(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="row">
      <Spinner label={isLong ? "Still working on it…" : "Looking at your plan…"} />
      <button className="q small" onClick={onStop}>
        Stop
      </button>
    </div>
  );
}
