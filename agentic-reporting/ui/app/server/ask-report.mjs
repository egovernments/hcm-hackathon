// "Ask about this report" on a reading page: what the page and the panel need. Moved out of read.mjs on 23 December 2026, unchanged.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), PLACES = ["state", "lga", "ward", "facility"];
// ---- ask about this report. The chat is the app's own (src/read/ask.tsx), built with it; without that build the page has no button.
const DIST = process.env.DIST ? path.resolve(process.env.DIST) : path.resolve(here, "../dist"); let built = { at: 0, script: "" };
function askScript() {
  const f = path.join(DIST, ".vite/manifest.json"); try { const at = statSync(f).mtimeMs; if (built.at !== at) { const e = JSON.parse(readFileSync(f, "utf8"))["src/read/ask.tsx"]; built = { at, script: e?.file ? "/" + e.file : "" }; } } catch { built = { at: 0, script: "" }; } return built.script;
}
const NOTE = "Answers use today's figures.";
export function asksOf(report, r, here, a) {
  const script = askScript(); if (!script || r.me?.role === "partner") return null; // partners have no chat, so none is offered
  if (!r.known) return { signIn: "/auth/login?next=" + encodeURIComponent(here) };
  return { script, url: here + (here.includes("?") ? "&" : "?") + "ask", questions: a.questions, note: report.sent || report.old ? NOTE : "" };
}
/** What the panel needs: the report as it is here, cut to the place on the page. The assistant applies the person's own limits again. */
export function askJson(report, r, p, root, a, made) {
  const at = p === root && report.spec ? null : p.path.split("/").filter(Boolean).map((value, i) => ({ dimension: PLACES[i], op: "eq", value })), spec = report.spec ?? made;
  const filters = (spec.filters ?? []).filter((f) => !at || !PLACES.includes(f.dimension)).concat(at ?? []), whole = [report.campaign.name, a.name, a.dates].filter(Boolean).join(" · ");
  return { me: r.me.id, key: `${report.saved ?? report.campaign.id}${p === root ? "" : "/" + p.path}`, savedId: report.saved ?? null, spec: { ...spec, id: report.saved ?? "", campaign: spec.campaign || report.campaign.name, filters }, canEdit: !!report.saved && !report.old && p === root && ["own", "edit"].includes(report.right), label: whole, questions: a.questions, edit: report.edit, note: report.sent || report.old ? NOTE : "", changed: a.changed };
}
