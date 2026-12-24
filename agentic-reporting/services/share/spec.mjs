// What a report or template may hold: checked and cleaned before anything is saved.
import * as P from "./policy.mjs";
import * as W from "./wording.mjs";
import { newAddress } from "./said.mjs";

const { Refusal } = P;
const SHOW = new Set(["kpi", "bar", "line", "table", "map", "text"]);
const KINDS = new Set(["breakdown", "series", "value", "rows", "points"]);
export const bad = (message, extra) => { throw new Refusal(422, "CHECK_REPORT", message, extra); };
export const text = (v, max, name) => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") bad(`${name} must be text.`);
  if (v.length > max) bad(`${name} is too long (at most ${max} characters).`);
  return v;
};

/** A title someone typed goes into a partner's file only if they said yes to that, for that very title: the answer is `titleForPartners` beside the
    spec, like `noteForPartners`. A mark already inside the spec counts only while the saved title is unchanged. Never set by itself. */
export function markTitle(spec, { titleForPartners: one, titlesForPartners: many } = {}, saved) {
  const line = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
  if (many !== undefined && (!Array.isArray(many) || many.length > 60 || many.some((t) => typeof t !== "string"))) throw new Refusal(422, "TITLE_FOR_PARTNERS", "Send the titles the author said yes to, as a list.", { confirm: "titlesForPartners" });
  // The parts: yes only to the titles that were listed. Earlier answers hold while a part still has that very title.
  const yeses = new Set((many ?? saved?.titlesForPartners ?? []).map(line)), parts = [...new Set((spec.sections ?? []).map((s) => line(s?.title)).filter((t) => t && yeses.has(t)))].filter((t) => { if (!P.holdsFigure(t)) return true; if (many) throw new Refusal(422, "TITLE_HAS_NUMBER", `Partners can't see "${t}", because it has a number in it. Take the number out, or leave the title off the list: they then see a neutral name.`, { title: t }); return false; }), said = one ?? (many && line(spec.title) !== line(P.partnerTitle({ ...spec, titleForPartners: false })) ? yeses.has(line(spec.title)) : undefined);
  delete spec.titlesForPartners; if (parts.length && spec.audience === "partner") spec.titlesForPartners = parts;
  if (said !== undefined && typeof said !== "boolean") throw new Refusal(422, "TITLE_FOR_PARTNERS", "Say yes or no: may partners see this title?", { confirm: "titleForPartners" });
  const yes = said ?? (saved?.titleForPartners === true && saved.title === spec.title);
  delete spec.titleForPartners;
  if (!yes || spec.audience !== "partner") return spec;
  if (/\p{N}/u.test(spec.title)) throw new Refusal(422, "TITLE_HAS_NUMBER", "Partners don't see typed titles with a number in them. Take the number out, or leave this off: their file then has the template's title.");
  spec.titleForPartners = true;
  return spec;
}
/** Checks the shape and keeps unknown fields, so UIs can store their own layout hints. */
export function cleanSpec(input, { checkAudience = true, tenant } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) bad("Send the report as `spec`.");
  const spec = structuredClone(input);
  spec.title = text(spec.title, 200, "The title").replace(/[\r\n]+/g, " ").trim();
  if (!spec.title) bad("Give the report a title.");
  spec.subtitle = text(spec.subtitle, 400, "The subtitle");
  spec.campaign = text(spec.campaign, 200, "The campaign");
  spec.audience ||= "internal";
  if (!["internal", "partner"].includes(spec.audience)) bad("Audience is either internal or partner.");
  spec.theme = text(spec.theme, 100, "The theme");
  spec.filters ??= [];
  if (!Array.isArray(spec.filters) || spec.filters.length > 20) bad("Filters must be a list of at most 20.");
  for (const f of spec.filters) if (!f || typeof f.dimension !== "string" || typeof f.op !== "string") bad("Each filter needs a dimension, an op and a value.");
  spec.sections ??= [];
  if (!Array.isArray(spec.sections) || spec.sections.length > 40) bad("Sections must be a list of at most 40.");
  const ids = new Set();
  spec.sections.forEach((s, i) => {
    if (!s || typeof s !== "object") bad(`Section ${i + 1} is empty.`);
    if (!SHOW.has(s.show)) bad(`Section ${i + 1}: "${String(s.show)}" is not a way to show data.`);
    s.title = text(s.title, 200, `Section ${i + 1}'s title`);
    s.note = text(s.note, 2000, `Section ${i + 1}'s note`);
    s.text = text(s.text, 20000, `Section ${i + 1}'s text`);
    s.query ??= {};
    if (typeof s.query !== "object" || Array.isArray(s.query)) bad(`Section ${i + 1}'s query is not valid.`);
    if (s.show !== "text" && Object.keys(s.query).length && !KINDS.has(s.query.kind)) bad(`Section ${i + 1}'s query is not a kind the data service knows.`);
    if (s.data !== undefined && s.data !== null && (typeof s.data !== "object" || !Array.isArray(s.data.columns) || !Array.isArray(s.data.rows))) bad(`Section ${i + 1}'s fixed figures need columns and rows.`);
    if (!s.data) delete s.data;
    if (typeof s.id !== "string" || !s.id || ids.has(s.id)) { let n = i + 1; while (ids.has(`s${n}`)) n++; s.id = `s${n}`; }
    ids.add(s.id);
  });
  if (checkAudience) P.mustSuitAudience(spec, tenant);
  return W.checkWording(spec);
}
export const figures = (s) => JSON.stringify([s.data?.columns, s.data?.rows]);
/** Marks fixed figures with who saved them. Unchanged ones keep their mark, and ones hidden from this person are put back from the version before. */
export function stampFixed(p, spec, before = null) {
  const old = (before?.sections ?? []).filter((s) => s.data);
  spec.sections = spec.sections.flatMap((s) => {
    delete s.hiddenForYou;
    if (!s.data) return [s];
    const was = s.data.withheld ? old.find((o) => o.id === s.id) : old.find((o) => figures(o) === figures(s));
    if (was) return [{ ...s, data: was.data }];
    return s.data.withheld ? [] : [{ ...s, data: { ...s.data, readBy: P.stampOf(p) } }];
  });
  return spec;
}
/** The report as this person may read it: fixed figures they may not see are taken out, the part itself stays. */
/** Reports go out under our name, so a text can't send people to an address nobody checked. For every way of saving. */
export const noAddress = (spec, before) => { const x = newAddress(spec, before); if (x) throw new Refusal(422, "TEXT", x.why, { at: x.at }); return spec; };
export const guard = (p, whole, own = true) => { const spec = p.role === "partner" && !own ? P.wordsForPartners(whole).spec : whole; return { ...spec, sections: (spec.sections ?? []).map((s) => { const why = P.hidesFixed(p, s); return why ? P.withhold(s, why) : s; }) }; };
const BLANKS = { campaign: "Which campaign?", area: "Which area?", period: "Which period?" };
export function cleanBlanks(list = []) {
  if (!Array.isArray(list)) bad("Blanks must be a list.");
  const seen = new Set();
  return list.map((b) => {
    if (!b || !Object.hasOwn(BLANKS, b.key)) bad("A blank is one of campaign, area or period.");
    if (seen.has(b.key)) bad(`The ${b.key} blank is there twice.`);
    seen.add(b.key);
    return { key: b.key, label: text(b.label, 100, "A blank's label") || BLANKS[b.key], required: Boolean(b.required), default: typeof b.default === "string" ? b.default : "" };
  });
}
