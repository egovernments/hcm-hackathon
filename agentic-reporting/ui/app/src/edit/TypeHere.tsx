/* A text of the page, being typed where it stands, in the page's own letters. It is kept as one step for Undo when the person is done, not letter by letter. */
import { useLayoutEffect, useRef, useState } from "react";

/** Typing on the page as a whole. Off: the bar and the page offer it nowhere, and texts are changed in the panel only. */
export const ON_PAGE = true;
export type Typed = { /** Keeps it; gives back why it can't be kept, or null. */ keep: (text: string) => string | null; done: (next?: "note") => void; say: (m: string) => void };
export function TypeHere({ value, label, hint, about, many, next, keep, done, say }: Typed & { value: string; label: string; hint?: string; /** Who won't read it, said while typing. */ about?: string | null; /** More than one line. */ many?: boolean; /** Tab goes on to the note. */ next?: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null), [text, setText] = useState(value), [why, setWhy] = useState<string | null>(null), over = useRef(false);
  useLayoutEffect(() => { const b = box.current!; b.style.height = "0"; b.style.height = b.scrollHeight + "px"; b.scrollIntoView({ block: "nearest" }); }, [text]);
  useLayoutEffect(() => { const b = box.current!; b.focus({ preventScroll: true }); b.setSelectionRange(b.value.length, b.value.length); if (!many) b.select(); }, []);
  const finish = (to?: "note") => { if (over.current) return; const no = text === value ? null : keep(text); if (no) { setWhy(no); box.current?.focus(); return; } over.current = true; done(to); };
  // Clicking elsewhere keeps the text. What can't be kept is not lost without a word.
  const leave = () => { if (over.current) return; const no = text === value ? null : keep(text); over.current = true; if (no) say(`${no} The text before is back.`); done(); };
  return <span className="type-here" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
    <textarea ref={box} rows={1} value={text} aria-label={label} placeholder={hint} aria-invalid={!!why} onInput={(e) => { setWhy(null); setText(many ? e.currentTarget.value : e.currentTarget.value.replace(/\n/g, " ")); }} onBlur={leave}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.nativeEvent?.stopPropagation?.(); over.current = true; done(); } if (e.key === "Enter" && !e.nativeEvent.isComposing && (!many || e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(); } if (e.key === "Tab" && !e.shiftKey && next) { e.preventDefault(); finish("note"); } }} />
    {about && !why && <span className="type-about">{about}</span>}
    {why && <span className="type-why" role="alert">{why}</span>}</span>;
}
