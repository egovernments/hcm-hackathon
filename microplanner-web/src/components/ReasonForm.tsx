// "Why?" and the buttons under it. Every change to a plan is logged with a reason, so most forms end like this.

import { useState, type ReactNode } from "react";
import { ErrorNote } from "./ui";

export interface ReasonFormProps {
  /** Fields above the reason, if the form has any. */
  children?: ReactNode;
  submitLabel: string;
  onSubmit: (reason: string) => void | Promise<void>;
  onCancel?: () => void;
  placeholder?: string;
  /** The reason may stay empty (it is still sent, as empty). */
  optional?: boolean;
  multiline?: boolean;
  /** A reason to start with; the user can change it. */
  defaultReason?: string;
  /** The fields above are not complete yet. */
  disabled?: boolean;
  busy?: boolean;
  error?: unknown;
}

export const REASON_MAX = 1000; // NOTE_MAX in the backend's schemas

export function ReasonForm({
  children,
  submitLabel,
  onSubmit,
  onCancel,
  placeholder = "Why?",
  optional = false,
  multiline = false,
  disabled = false,
  busy = false,
  error,
  defaultReason = "",
}: ReasonFormProps) {
  const [reason, setReason] = useState(defaultReason);
  const ready = !disabled && !busy && (optional || reason.trim() !== "");
  const field = {
    className: "i",
    value: reason,
    placeholder,
    maxLength: REASON_MAX,
    "aria-label": optional ? "Why? (optional)" : "Why?",
    onChange: (e: { target: { value: string } }) => setReason(e.target.value),
  };
  return (
    <div className="stack tight rise">
      {children}
      {multiline ? <textarea {...field} /> : <input {...field} />}
      <ErrorNote error={error} />
      <div className="row tight">
        <button className="b" disabled={!ready} onClick={() => void onSubmit(reason.trim())}>
          {submitLabel}
        </button>
        {onCancel && (
          <button className="q" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
