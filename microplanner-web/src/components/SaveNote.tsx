import type { AutosaveState } from "./useAutosave";

const WORDS: Record<AutosaveState, string> = {
  saved: "Every change is saved by itself.",
  waiting: "Saving…",
  saving: "Saving…",
  failed: "The last change is not saved yet.",
};

export function SaveNote({ state }: { state: AutosaveState }) {
  return (
    <span role="status" className={`small ${state === "failed" ? "problem" : "muted"}`}>
      {state === "saved" && <span aria-hidden="true">✓ </span>}
      {WORDS[state]}
    </span>
  );
}
