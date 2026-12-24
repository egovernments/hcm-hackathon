import type { Question, Values } from "../../api/collectTypes";
import { isAnswered, isPosition, withValue } from "../../lib/answers";
import { heading } from "../../lib/answerWords";
import { FieldName } from "./FieldName";
import { PositionField } from "./PositionField";
import { QuestionInput } from "./QuestionInput";

interface Props {
  questions: Question[];
  values: Values;
  /** The place the questions are about. */
  about: string;
  /** The sites somebody can choose from. */
  sites?: string[];
  onChange: (values: Values) => void;
}

/** What the form asks about one place: first what must be answered, the rest below it. */
export function Questions(props: Props) {
  const must = props.questions.filter((q) => q.required);
  const more = props.questions.filter((q) => !q.required);
  const hasBoth = must.length > 0 && more.length > 0;
  return (
    <>
      {must.length > 0 && <Group {...props} questions={must} />}
      {hasBoth && <h4 className="if-known">Optional: only if you know it</h4>}
      {more.length > 0 && <Group {...props} questions={more} sayOptional={!hasBoth} />}
    </>
  );
}

function Group({ questions, values, about, sites = [], sayOptional, onChange }: Props & { sayOptional?: boolean }) {
  const position = questions.filter(isPosition);
  return (
    <div className="fields">
      {questions
        .filter((q) => !isPosition(q))
        .map((q) => (
          <div key={q.key} className="field">
            <FieldName required={q.required} isAnswered={isAnswered(q, values[q.key])} sayOptional={sayOptional}>
              {heading(q)}
            </FieldName>
            <QuestionInput
              question={q}
              value={values[q.key]}
              about={about}
              sites={sites}
              onChange={(value) => onChange(withValue(values, q.key, value))}
            />
          </div>
        ))}
      {position.length > 0 && <PositionField questions={position} {...{ values, about, onChange }} />}
    </div>
  );
}
