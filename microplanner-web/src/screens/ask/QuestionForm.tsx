// The field for the next question. It stays at the bottom of the panel, in view and ready to type.

import type { KeyboardEvent } from "react";
import type { Conversation } from "./useConversation";

/** The server takes no longer question. */
const LONGEST = 500;
const NEARLY = 450;

export function QuestionForm({ conversation }: { conversation: Conversation }) {
  const { draft, setDraft, waiting, ask, startOver, exchanges } = conversation;
  const question = draft.trim();
  const canSend = question !== "" && waiting === null;

  const send = () => {
    if (!canSend) return;
    setDraft("");
    void ask(question);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // While a word is being composed (Hindi, Chinese…), Enter belongs to the word.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="chat-form">
        <textarea
          className="i grow"
          aria-label="Your question"
          placeholder="Your question"
          rows={1}
          maxLength={LONGEST}
          // On a phone the keyboard would cover the examples.
          autoFocus={window.matchMedia?.("(pointer: fine)").matches}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className="b" disabled={!canSend}>
          Ask
        </button>
      </div>
      {draft.length >= NEARLY && (
        <p className="muted small flush" role="status">
          {draft.length} of {LONGEST} letters
        </p>
      )}
      {exchanges.length > 0 && (
        <button type="button" className="q small" onClick={startOver}>
          Start over
        </button>
      )}
    </form>
  );
}
