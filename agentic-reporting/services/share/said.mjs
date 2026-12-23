// What people may type into a report. No imports: pages can use these same rules.
/** A text as people see it: without characters that show nothing and could split an address or a number in two, and with letters in their usual width. */
export const seen = (t) => String(t ?? "").normalize("NFKC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "");
/** Web and mail addresses: a report goes out under our name, so it can't send people to an address nobody checked. */
const LINK = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|javascript:|data:(?:[\w.+-]+\/|,)|mailto:)|[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
// A bare name, such as example.org. Its end is all small or all capital letters: "first.In the evening" only lacks a space.
const NAME = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|org|net|io|info|co|ng|mz|ke|in|app|dev|xyz|ru|cn|link|site|online|top|me|ly|COM|ORG|NET|IO|INFO|CO|NG|MZ|KE|IN|APP|DEV|XYZ|RU|CN|LINK|SITE|ONLINE|TOP|ME|LY)\b(?!\.\w)/;
export const holdsLink = (t) => { const s = seen(t); return LINK.test(s) || NAME.test(s); };

const NO_LINK = "Take the web or mail address out. A report can't send people to an address nobody has checked.";
/** Every text of a report that a person can type: [[its place, the text]]. */
const typedTexts = (spec) => [["title", spec.title], ["subtitle", spec.subtitle], ...(spec.sections ?? []).flatMap((s) => [...["title", "note", "text", "emptyText"].map((f) => [`${s.id}.${f}`, s[f]]), ...Object.entries(s.columnLabels ?? {}).map(([k, v]) => [`${s.id}.columnLabels.${k}`, v])])];
/** The first new or changed text with a web or mail address: { at, why }, or null. What was there before stays. */
export function newAddress(spec, before) {
  const old = new Map(before ? typedTexts(before) : []), x = typedTexts(spec).find(([at, t]) => t && t !== old.get(at) && holdsLink(t));
  return x ? { at: x[0], why: NO_LINK } : null;
}
