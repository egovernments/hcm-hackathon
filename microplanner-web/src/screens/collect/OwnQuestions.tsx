import { useState } from "react";
import type { Kind, OwnQuestion } from "../../api/collectTypes";
import { Chip } from "../../components/ui";

const KINDS: { kind: Kind; text: string }[] = [
  { kind: "text", text: "Text" },
  { kind: "number", text: "Number" },
  { kind: "choice", text: "One of several answers" },
  { kind: "yes_no", text: "Yes or no" },
  { kind: "date", text: "Date" },
];
const NEW: OwnQuestion = { label: "", kind: "text", required: false, options: [] };
const MAX_QUESTIONS = 20;

/** Questions the campaign does not have. The plan keeps the answers as extra information. */
export function OwnQuestions({
  questions,
  onChange,
}: {
  questions: OwnQuestion[];
  onChange: (questions: OwnQuestion[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="c pad">
      <h3>Your own questions</h3>
      <p className="muted small">
        Asked for each village. The plan keeps the answers as extra information and does not calculate with them.
      </p>
      {questions.map((q, index) => (
        <div key={index} className="row tight divided">
          <span className="grow">
            {q.label}
            <span className="muted small block">
              {KINDS.find((k) => k.kind === q.kind)?.text}
              {q.options.length > 0 && `: ${q.options.join(", ")}`}
            </span>
          </span>
          {q.required && <Chip tone="blue">Must be answered</Chip>}
          <button
            className="q"
            aria-label={`Remove ${q.label}`}
            onClick={() => onChange(questions.filter((_, i) => i !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      {adding ? (
        <NewQuestion
          onAdd={(question) => {
            onChange([...questions, question]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        questions.length < MAX_QUESTIONS && (
          <button className="s gap-above" onClick={() => setAdding(true)}>
            + Add a question
          </button>
        )
      )}
    </div>
  );
}

function NewQuestion({ onAdd, onCancel }: { onAdd: (question: OwnQuestion) => void; onCancel: () => void }) {
  const [question, setQuestion] = useState(NEW);
  const [answers, setAnswers] = useState("");
  const options = answers
    .split("\n")
    .map((o) => o.trim())
    .filter(Boolean);
  const isChoice = question.kind === "choice";
  const ready = question.label.trim() !== "" && (!isChoice || options.length >= 2);
  return (
    <div className="divided gap-above">
      <label className="f">
        Question
        <input
          className="i"
          value={question.label}
          maxLength={60}
          placeholder="Is there a market day?"
          onChange={(e) => setQuestion({ ...question, label: e.target.value })}
        />
      </label>
      <label className="f">
        Kind of answer
        <select
          className="i"
          value={question.kind}
          onChange={(e) => setQuestion({ ...question, kind: e.target.value as Kind })}
        >
          {KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.text}
            </option>
          ))}
        </select>
      </label>
      {isChoice && (
        <label className="f">
          Answers to choose from <span className="hint">One on each line, at least two.</span>
          <textarea className="i" value={answers} onChange={(e) => setAnswers(e.target.value)} />
        </label>
      )}
      <label className="row tight spaced">
        <input
          type="checkbox"
          checked={question.required}
          onChange={(e) => setQuestion({ ...question, required: e.target.checked })}
        />
        Must be answered
      </label>
      <div className="row">
        <button
          className="b"
          disabled={!ready}
          onClick={() => onAdd({ ...question, label: question.label.trim(), options: isChoice ? options : [] })}
        >
          Add this question
        </button>
        <button className="q" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
