// In front of every way to the AI model: words that may be about somebody's health don't go there. When in doubt, they are. A person gets them by the desk's fixed rules, as always.
// The check itself is shared with the engine (services/share/health.mjs). If it is missing or fails, nothing goes to the model.
const shared = await import("../../../services/share/health.mjs").catch(() => null);
const no = () => false;
/** "[name]" is the shared check's own mark for a person whose name was replaced. The desk replaces none, so whoever types it, or PERSON, has written an unknown word and nothing more. */
const plain = (t) => String(t).replace(/[[\]{}<>]+/g, " ").replace(/\b(?:PERSON|PLACE)\b/gu, (w) => w.toLowerCase());
/** May these words go to the model? Only a plain true counts. */
export const forModel = (text, places = [], check = shared?.forModel ?? no) => { try { return check(plain(text), { places }) === true; } catch { return false; } };
/** Was a sign of illness, injury or death recognised? Only for what the desk says; it never lets anything through. */
export const isIll = (text, places = [], check = shared?.healthOf) => { try { return check?.(plain(text), { places }) === "health"; } catch { return false; } };
/** Might it be about somebody who is ill? Also when nobody can tell, because the check is missing: a needless sentence costs three seconds. */
export const maybeIll = (text, places = [], check = shared?.healthOf) => { try { return check?.(plain(text), { places }) !== "ordinary"; } catch { return true; } };
export const gateReady = () => typeof shared?.forModel === "function";

const LIST = 60, last = (p) => String(p).split("/").at(-1);
/**
 * What the model may know of this turn, or null: then the fixed rules go on.
 * One sentence that isn't clearly ordinary closes the way for the rest of the call: "since yesterday" is ordinary by itself, but it may be about the child from before. So `heard`, everything the caller has said, is looked at each time.
 */
export function open(o, check) {
  const places = [...new Set([...(o.places ?? []), ...(o.names ?? []), ...(o.caller?.places ?? [])].map(last))].slice(0, LIST), ok = (t) => forModel(String(t), places, check), all = (list) => list.filter((t) => t !== null && t !== undefined && String(t).trim()).every(ok);
  if (!ok(o.text) || !all([o.draft, ...(o.heard ?? []), ...(o.turns ?? []).filter((t) => t.who === "caller").map((t) => t.text)])) return null;
  if (o.brief && !all([...(o.brief.sentences ?? []), o.brief.question])) return null;
  const { heard, names, ...rest } = o; return rest;
}
