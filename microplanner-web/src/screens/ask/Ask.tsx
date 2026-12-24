// "Ask about this plan": the button in the header and the conversation behind it. Closing the panel keeps the
// conversation; leaving the plan ends it. Nothing of it is stored.

import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api/client";
import type { AssistantAnswer, Microplan } from "../../api/types";
import { Drawer } from "../../components/Drawer";
import { ErrorNote, Spinner, useAction } from "../../components/ui";
import { AnswerCard } from "./AnswerCard";

const QUESTIONS = ["Which areas have the biggest gap?", "What do I still have to decide?", "What does the plan cost?"];
const CHANGE = "Add 10% buffer stock";
/** The server takes this many earlier turns, and questions of this length. */
const REMEMBERED = 10;
const LONGEST = 500;

interface Asked {
  question: string;
  answer: AssistantAnswer;
}

export function Ask({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<Asked[]>([]);
  return (
    <>
      <button className="s small ask-button" onClick={() => setOpen(true)}>
        Ask
      </button>
      {open &&
        createPortal(
          <Drawer label="Ask about this plan" heading="Ask about this plan" onClose={() => setOpen(false)}>
            <Conversation
              plan={plan}
              asked={asked}
              onAsked={(a) => setAsked((all) => [...all, a])}
              onChange={onChange}
            />
          </Drawer>,
          document.body, // the header would keep the panel below the page
        )}
    </>
  );
}

function Conversation({
  plan,
  asked,
  onAsked,
  onChange,
}: {
  plan: Microplan;
  asked: Asked[];
  onAsked: (asked: Asked) => void;
  onChange: () => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null);
  const action = useAction();
  const examples = plan.status === "final" ? QUESTIONS : [...QUESTIONS, CHANGE];

  const ask = async (question: string) => {
    setWaiting(question);
    const before = asked.slice(-REMEMBERED).map((a) => ({ question: a.question, answer: a.answer.text }));
    const answer = await action.run(() => api.ask(plan.id, question, before));
    setWaiting(null);
    if (!answer) return; // the question stays in the field, to send again
    setText("");
    onAsked({ question, answer });
  };

  return (
    <div className="chat">
      {!asked.length && !waiting && (
        <p className="muted">
          Ask in your own words, in any language, or say what to change. Nothing changes until you confirm it.
        </p>
      )}
      <div aria-live="polite">
        {asked.map((a, index) => (
          <div key={index}>
            <p className="chat-question">{a.question}</p>
            <AnswerCard
              plan={plan}
              question={a.question}
              answer={a.answer}
              isLast={index === asked.length - 1 && !waiting}
              onChange={onChange}
            />
          </div>
        ))}
        {waiting && (
          <>
            <p className="chat-question">{waiting}</p>
            <Spinner label="Looking at your plan…" />
          </>
        )}
      </div>
      <ErrorNote error={action.error} />
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void ask(text.trim());
        }}
      >
        <input
          className="i grow"
          aria-label="Your question"
          placeholder="Your question"
          maxLength={LONGEST}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="b" disabled={action.busy || !text.trim()}>
          Ask
        </button>
      </form>
      <div className="chat-examples" role="group" aria-label="Examples">
        {examples.map((example) => (
          <button key={example} className="s small" disabled={action.busy} onClick={() => void ask(example)}>
            {example}
          </button>
        ))}
      </div>
      <p className="muted small">
        The AI sees the places of this plan and their totals, never households, staff or contacts. Every number comes
        from the plan.
      </p>
    </div>
  );
}
