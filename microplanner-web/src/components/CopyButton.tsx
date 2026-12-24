import { useEffect, useState } from "react";

const SHOWN_MS = 2500;

/** Copies a text. Where the browser does not allow it, shows the text to copy by hand. */
export function CopyButton({ text, children }: { text: string; children: string }) {
  const [state, setState] = useState<"ready" | "copied" | "by_hand">("ready");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("ready"), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("by_hand");
    }
  };
  return (
    <>
      <button type="button" className="q" onClick={() => void copy()}>
        <span role="status">{state === "copied" ? "Copied" : children}</span>
      </button>
      {state === "by_hand" && (
        <textarea
          className="i"
          readOnly
          autoFocus
          aria-label="Copy this text"
          value={text}
          rows={4}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  );
}
