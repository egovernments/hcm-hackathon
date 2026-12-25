// Texts of a report that people change, and what they may hold. No imports, and nothing beyond the report itself is needed: this service, Report
// setup (its server and its page) and the reports app can all use these same rules.
// A live figure stands in a text as {{part|key}}, a reference to that part's own figure ("*" is the whole report). The export service fills it in.
export const REF = /\{\{([^{}|]{1,60})\|([a-z][a-z_.]{0,40})\}\}/g;
export const LIMITS = { title: 160, subtitle: 240, said: 400, note: 1000, text: 4000 };
export const refsIn = (t) => [...String(t ?? "").matchAll(REF)].map((m) => ({ part: m[1], key: m[2] }));

/** One line, without spaces around it. */
export const line = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\b\\.?", DAY = "(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?", YEAR = "20\\d\\d(?![\\d%]|[.,]\\d|\\s*%)";
export const NOT_FIGURES = [ // dates and cycle numbers. Months need their capital, or "3 may have died" would pass as a date
  /\b20\d\d-[01]\d-[0-3]\d\b/g, new RegExp(`\\b${DAY}(?:\\s+${MONTH})?(?:\\s*(?:to|and|-|–)\\s*${DAY})?\\s+${MONTH}(?:,?\\s+${YEAR})?`, "g"), new RegExp(`\\b${MONTH}\\s+${DAY}(?![\\d%]|[.,]\\d|\\s*%)(?=,?\\s+${YEAR}|\\s*(?:$|[:;,.)–-]))(?:,?\\s+${YEAR})?`, "g"),
  /\bcycles\s+[1-9]\s*(?:to|and|-|–)\s*[1-9](?=\s*(?:$|[:;,.)](?!\d)))/gi, /\bcycle\s+[1-9](?![\d%]|[.,]\d|\s*%)/gi, new RegExp(`\\b${YEAR}`, "g"),
];
/** Did somebody type a number that stands for a figure? Nothing checks it or keeps it up to date. */
export const holdsFigure = (t) => /\p{N}/u.test(NOT_FIGURES.reduce((x, r) => x.replace(r, " "), line(t))); // also inside {{…}}: nothing fills that in yet, so it would be read as typed

/** A text as people see it: without characters that show nothing and could split an address or a number in two, and with letters in their usual width. */
export const seen = (t) => String(t ?? "").normalize("NFKC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "");
/** Web and mail addresses: a report goes out under our name, so it can't send people to an address nobody checked. */
const LINK = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|javascript:|data:(?:[\w.+-]+\/|,)|mailto:)|[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
// A bare name, such as example.org. Its end is all small or all capital letters: "first.In the evening" only lacks a space.
const NAME = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|org|net|io|info|co|ng|mz|ke|in|app|dev|xyz|ru|cn|link|site|online|top|me|ly|COM|ORG|NET|IO|INFO|CO|NG|MZ|KE|IN|APP|DEV|XYZ|RU|CN|LINK|SITE|ONLINE|TOP|ME|LY)\b(?!\.\w)/;
export const holdsLink = (t) => { const s = seen(t); return LINK.test(s) || NAME.test(s); };

/** Plain characters only: no control or direction marks. One line where one line belongs. */
export function tidy(t, field) {
  const s = String(t ?? "").normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\ue000-\uf8ff\ufeff]/g, "");
  return field === "text" ? s.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
}
const NO_LINK = "Take the web or mail address out. A report can't send people to an address nobody has checked.";
/** Why this text can't be kept, in plain words, or null. */
export function wrong(t, field) {
  if (t.length > LIMITS[field]) return `Keep it under ${LIMITS[field]} characters.`;
  if (holdsLink(t)) return NO_LINK;
  if ((field === "title" || field === "subtitle") && refsIn(t).length) return "Titles take no figures: they are also used in file names and email subjects.";
  return null;
}
/** Do partners read the words of this part, or of the report itself, as they are? Report titles and the headings of figures get a neutral name for them. */
export const partnersRead = (x) => x.internalOnly === false;
/** The same for a text in its place: nobody can type a number that the partner rules never saw. This service refuses it too, whoever saves (policy.mjs, mustBeClear). */
export const wrongIn = (spec, part, field, t) => wrong(t, field) ?? ((["note", "text", "subtitle"].includes(field) || (field === "title" && part?.show === "text")) && partnersRead(part ?? spec) && holdsFigure(t)
  ? `Partners read this ${part ? "part" : "report"}, so ${part ? "its" : "this"} text can't hold a typed number. Dates and cycle numbers are fine.` : null);
/** Every text of a report that a person can type: [[its place, the text]]. */
const typedTexts = (spec) => [["title", spec.title], ["subtitle", spec.subtitle], ...(spec.sections ?? []).flatMap((s) => [...["title", "note", "text", "emptyText"].map((f) => [`${s.id}.${f}`, s[f]]), ...Object.entries(s.columnLabels ?? {}).map(([k, v]) => [`${s.id}.columnLabels.${k}`, v])])];
/** The first new or changed text with a web or mail address: { at, why }, or null. What was there before stays. */
export function newAddress(spec, before) {
  const old = new Map(before ? typedTexts(before) : []), x = typedTexts(spec).find(([at, t]) => t && t !== old.get(at) && holdsLink(t));
  return x ? { at: x[0], why: NO_LINK } : null;
}
/** Every text of a report that a person can change: [[its place, the object it is in, its field]]. */
export const textsOf = (spec) => [["title", spec, "title"], ["subtitle", spec, "subtitle"], ["said", spec, "said"], ...(spec.sections ?? []).flatMap((s) => ["title", "said", "note", "text"].map((f) => [`${s.id}.${f}`, s, f]))];
/**
 * Typed numbers a writer should be asked about before they go to somebody who sees less: [{ at, text }]. Every interface asks with this same rule.
 * ours: tells whether a text came with the ready-made report. before: the saved version, then only new or changed texts count. message: the sender's own.
 * Headings of figures count only when somebody typed them (`auto: false`).
 */
export function typedNumbers(spec, { before = null, message = "", ours = () => false } = {}) {
  const old = new Map(before ? textsOf(before).map(([at, o, f]) => [at, line(o[f])]) : []);
  const texts = textsOf(spec).filter(([at, o, f]) => f !== "said" && !(f === "title" && o !== spec && o.auto !== false) && typeof o[f] === "string" && holdsFigure(o[f]) && !ours(o[f]) && old.get(at) !== line(o[f])).map(([at, o, f]) => ({ at, text: o[f] }));
  return message && holdsFigure(message) ? [...texts, { at: "message", text: message }] : texts;
}
/** "How was it going on this day?" is wrong for a report over several days. */
export const onDates = (t) => (t ?? "").replace(/\bon this day\b/, "on these dates");

/**
 * One text changed: { spec } with the change, or { why } it can't be, in words to show. The report that was given stays as it is.
 * at: "title", "subtitle", "PART.title", "PART.note" or "PART.text". Who changed it and what it was before is noted by this service on saving.
 */
export function changeText(spec, at, text) {
  const [, id, field] = /^(?:(.+)\.)?([a-z]+)$/.exec(at) ?? [], part = id ? spec.sections.find((s) => s.id === id) : null;
  if (!(id ? ["title", "note", "text"] : ["title", "subtitle"]).includes(field) || (id && !part) || (field === "text" && part.show !== "text")) return { why: "This text can't be changed here." };
  const t = tidy(text, field), why = wrongIn(spec, part, field, t); if (why) return { why };
  if (!t && field === "title") return { why: "Give it a title." };
  if (!t && field === "text") return { why: "Write something, or remove the section under Sections." };
  return { spec: id ? { ...spec, sections: spec.sections.map((s) => (s === part ? { ...s, [field]: t } : s)) } : { ...spec, [field]: t } };
}

/** Said wherever somebody types words into a report, in every interface. */
export const EVERYONE_READS = "Everyone who gets this report reads your words, also people who may see only part of these figures.";
/** May this reader not see everything the writer sees? Then a number somebody typed can tell them what the page would keep from them. An area we don't know counts as one. */
export const seesLess = (mine, theirs) => !(theirs === "*" || (!!mine && !!theirs && `${mine}|`.startsWith(`${theirs}|`)));
