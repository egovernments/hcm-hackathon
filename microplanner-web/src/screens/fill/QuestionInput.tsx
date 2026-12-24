import { useEffect, useState } from "react";
import type { Question, Value } from "../../api/collectTypes";
import { readNumber, valueProblem } from "../../lib/answers";
import { optionLabel } from "../../lib/answerWords";

const TEXT_LENGTH = 500;
const BUTTONS_UP_TO = 3; // answers: one click for each. More of them are a list to open

interface Props {
  question: Question;
  value: Value | undefined;
  onChange: (value: Value | undefined) => void;
  /** Of which place, for people who hear the page: "People living there, Kalgoa 1". */
  about: string;
  /** The sites somebody can choose from. */
  sites: string[];
}

/** One question of a form. */
export function QuestionInput({ question, value, onChange, about, sites }: Props) {
  const label = `${question.label}, ${about}`;
  if (question.kind === "number") return <NumberInput {...{ question, value, onChange }} label={label} />;
  if (question.kind === "text" || question.kind === "date")
    return (
      <input
        className="i"
        type={question.kind}
        aria-label={label}
        aria-required={question.required}
        value={String(value ?? "")}
        maxLength={TEXT_LENGTH}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
    );
  const options =
    question.kind === "yes_no"
      ? [
          { value: "true", text: "Yes" },
          { value: "false", text: "No" },
        ]
      : (question.kind === "site" ? sites : question.options).map((o) => ({
          value: o,
          text: optionLabel(question, o),
        }));
  const read = (text: string) => (question.kind === "yes_no" ? text === "true" : text);
  if (question.kind === "site" && !options.length) return <p className="problem">Add a site first, in part 1</p>;
  if (options.length <= BUTTONS_UP_TO)
    return (
      <div className="answer-buttons" role="group" aria-label={label}>
        {options.map((o) => {
          const isChosen = o.value === String(value ?? "");
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={isChosen}
              onClick={() => onChange(isChosen ? undefined : read(o.value))} // once more: no answer
            >
              {o.text}
            </button>
          );
        })}
      </div>
    );
  return (
    <select
      className="i"
      aria-label={label}
      aria-required={question.required}
      value={String(value ?? "")}
      onChange={(e) => onChange(e.target.value === "" ? undefined : read(e.target.value))}
    >
      <option value="">Choose…</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.text}
        </option>
      ))}
    </select>
  );
}

/** Keeps what was typed ("3." on the way to 3.5) next to the number it means. */
function NumberInput({
  question,
  value,
  onChange,
  label,
}: Pick<Props, "question" | "value" | "onChange"> & { label: string }) {
  const [text, setText] = useState(String(value ?? ""));
  const [left, setLeft] = useState(true); // says what is wrong only after leaving the field, not at the first digit
  useEffect(() => {
    setText((typed) => (readNumber(question, typed) === value ? typed : String(value ?? "")));
  }, [question, value]);
  const problem = left ? valueProblem(question, value) : null;
  return (
    <>
      <input
        className={`i ${problem ? "wrong" : ""}`}
        inputMode={question.minimum !== null && question.minimum < 0 ? "text" : question.whole ? "numeric" : "decimal"}
        aria-label={label}
        aria-required={question.required}
        aria-invalid={problem !== null}
        value={text}
        maxLength={30}
        onFocus={() => setLeft(false)}
        onBlur={() => setLeft(true)}
        onChange={(e) => {
          setText(e.target.value);
          onChange(readNumber(question, e.target.value));
        }}
      />
      {problem && <span className="problem">{problem}</span>}
    </>
  );
}
