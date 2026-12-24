// One answer of the assistant: its text, the changes it worked out (`children`) and where the numbers come from.

import type { ReactNode } from "react";
import type { AssistantAnswer } from "../../api/types";
import { inBlocks, type TextBlock } from "../../lib/answerText";

export function AnswerCard({ answer, children }: { answer: AssistantAnswer; children: ReactNode }) {
  return (
    <div className="chat-answer rise">
      {inBlocks(answer.text).map((block, index) => (
        <Block key={index} block={block} />
      ))}
      {children}
      <p className="muted small">
        {answer.looked_at.length > 0 && `Looked at ${answer.looked_at.join(", ")}. `}
        {!answer.by_ai && "Answered without AI."}
      </p>
    </div>
  );
}

function Block({ block: { kind, lines } }: { block: TextBlock }) {
  if (kind === "text") return <p>{lines.join(" ")}</p>;
  const List = kind === "numbered" ? "ol" : "ul";
  return (
    <List className="list">
      {lines.map((line, index) => (
        <li key={index}>{line}</li>
      ))}
    </List>
  );
}
