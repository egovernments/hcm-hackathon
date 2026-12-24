// Report types a person made: a new one, a changed one, and offering it to others.
import { isClosed } from "../../src/closed.mjs";
import { dated, No } from "./dates.mjs";
import { body, mustSetUp, share } from "./base.mjs";
import { nameOf, typesFor } from "./lists.mjs";
import { saveCopy } from "./save.mjs";

// ---- the person's own report types
/** A type is for any campaign, place and dates, so what the report on screen was filled in with comes out again. */
function asType(spec, me) {
  const place = (me.area?.code ?? "*").split("|"), LEVELS = ["state", "lga", "ward", "facility", "community"], mine = (f) => !isClosed(f) && (f.op ?? "eq") === "eq" && (f.dimension === "campaign" || place[LEVELS.indexOf(f.dimension)] === f.value);
  const free = dated(spec, null), { campaign, filled, range, titleForPartners, ...rest } = free;
  return { ...rest, campaign: "", filters: (free.filters ?? []).filter((f) => !mine(f)), sections: free.sections.map((s) => { if (!s.query?.kind) return s; const { time, ...q } = s.query; return { ...s, query: { ...q, filters: (q.filters ?? []).filter((f) => !mine(f)) } }; }) };
}
const BLANKS = [{ key: "campaign", label: "Which campaign?", required: true }, { key: "area", label: "Which area?", required: false }, { key: "period", label: "Which dates?", required: false }];
const words = (v, most, what) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); if (!s || s.length > most) throw new No(422, "WORDS", s ? `Keep ${what} under ${most} characters.` : `Write ${what}.`); return s; };
export async function newType(req) {
  const { me, can } = await mustSetUp(req), b = await body(req); if (!can.newType) throw new No(403, "NO_TYPES", "You can't make report types.");
  const title = words(b.title, 80, "a name"), subtitle = words(b.question, 160, "the question it answers"); let sections = [];
  if (Array.isArray(b.spec?.sections)) sections = asType(b.spec, me).sections; // suggested by the chat, and confirmed by the person
  else if (b.from) { const t = (await typesFor(req)).find((x) => nameOf(x) === b.from); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you."); sections = (await share(req, `/templates/${encodeURIComponent(t.id)}`)).template.spec.sections; }
  const { template } = await share(req, "/templates", { method: "POST", body: { spec: { title, subtitle, audience: can.partnerOnly ? "partner" : "internal", campaign: "", filters: [], sections }, blanks: BLANKS, requiresApproval: false } });
  return { id: template.id };
}
export async function saveType(req) {
  const { me } = await mustSetUp(req), b = await body(req), t = (await typesFor(req)).find((x) => x.id === b.type);
  if (!t || t.right !== "own") throw new No(403, "NOT_YOURS", "Only its author can change this report type.");
  const spec = { ...asType(b.spec, me), title: t.title, subtitle: t.subtitle }, { template } = await share(req, `/templates/${encodeURIComponent(t.id)}`, { method: "PUT", body: { spec, baseVersion: b.version, blanks: BLANKS, requiresApproval: false } });
  const saved = b.saved ? await saveCopy(req, me, { ...b, changed: true }) : null; // the copy being sent, or tested, keeps up with its type
  return { version: template.version, saved };
}
/** Offered to everyone in the organisation's campaign team, or taken back. Partners never see it: share keeps internal types from them. */
export async function offer(req) {
  const { can } = await mustSetUp(req), b = await body(req); if (!can.offer) throw new No(403, "NO_OFFER", `${can.whyOffer ?? "You can't offer a type to others"}.`);
  await share(req, `/templates/${encodeURIComponent(b.type)}/access`, { method: "PUT", body: b.on ? { level: "everyone" } : { level: "private", with: [] } }); return { offered: !!b.on };
}
