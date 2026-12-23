// Words from a phone call that the caller didn't confirm (CONTRACT.md, 61): every message built on them says so, and a request shows it.
// It changes nothing else: not the health check, not the limits, not who is told.
import { isWritten } from "./rules.mjs";

/** Is one of the reports this rests on not confirmed? Upwards from each event to the nearest thing a person wrote; what was said earlier in the story doesn't count. */
export function unconfirmed(ctx, events, seen = new Set()) {
  return events.some((e) => {
    if (!e || seen.has(e.id)) return false; seen.add(e.id);
    return isWritten(e) ? e.data.confirmed === false : unconfirmed(ctx, e.causes.map((id) => ctx.core.get(id)), seen);
  });
}
/** A text with a fixed sentence at its end, once: { text, native_read }. */
export function withSentence(ctx, { text, native_read = true }, pattern, language) {
  const more = ctx.render({ pattern, facts: [], language });
  return text.includes(more.text) ? { text, native_read } : { text: `${text} ${more.text}`, native_read: native_read && more.native_read };
}
