/* The question about numbers somebody typed, before they go to people who may see less. The Send and the Save window ask it with the same words. */
import { ShareError } from "../store";

/** The texts the sharing service wants a yes to, or null when it refused for another reason. */
export const wantsYes = (e: unknown): string[] | null => e instanceof ShareError && e.code === "TYPED_NUMBERS" && e.texts?.length ? [...new Set(e.texts.map((t) => t.text))] : null;
export const SAY_YES = "Say if they may all see the numbers you typed.";
export function AskTyped({ texts, message, yes, onYes }: { texts: string[]; /** The sender's own message, when it is one of them. */ message?: string; yes: boolean; onYes: (yes: boolean) => void }) {
  const n = texts.length, only = n === 1 && texts[0] === message;
  return <fieldset className="ask-typed"><legend>{only ? "Your message has a number" : `This report ${message && texts.includes(message) ? "and your message have" : "has"} ${n === 1 ? "a text with a number" : `${n} texts with numbers`}`} you typed. Some of the people who get it may not see all of your area's figures.</legend>
    <ul>{texts.map((t) => <li key={t}>{t.length > 200 ? t.slice(0, 200) + "…" : t}</li>)}</ul><label className="tick"><input type="checkbox" checked={yes} onChange={(e) => onYes(e.target.checked)} />Yes, they may see them</label></fieldset>;
}
