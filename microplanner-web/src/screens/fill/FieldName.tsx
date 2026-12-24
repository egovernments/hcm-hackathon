import type { ReactNode } from "react";

/** What is asked, whether it must be answered, and whether it is. */
export function FieldName({
  children,
  required,
  isAnswered,
  sayOptional = false,
}: {
  children: ReactNode;
  required: boolean;
  isAnswered: boolean;
  /** No heading above says it already. */
  sayOptional?: boolean;
}) {
  return (
    <span className="field-name">
      {children} {required && !isAnswered && <span className="must">Required</span>}
      {required && isAnswered && (
        <span className="done-mark" role="img" aria-label="Answered">
          ✓
        </span>
      )}
      {!required && sayOptional && <span className="optional">Optional</span>}
    </span>
  );
}
