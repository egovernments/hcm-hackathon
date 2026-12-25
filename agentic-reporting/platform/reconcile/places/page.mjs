// The finished report page, /r/<campaign>. Its figures are read off the page as a reader sees them, so they are rounded.
import { HEADERS, ask } from "./service.mjs";
import { LEVELS, where } from "../lib/list.mjs";

export const APP = process.env.RECONCILE_APP ?? process.env.APP_URL ?? "http://127.0.0.1:8518";
const plain = (h) => h.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
/** "85%" → { value: 85, digits: 0 }; "1,760" → { value: 1760, digits: 0 }; "No records" → { value: null }. */
export function printed(t) {
  const m = /^([-−–+]?)([\d,]+(?:\.\d+)?)\s*%?(?: |$)/.exec(t.trim());
  if (!m) return /^(no|not)\b|^–$/i.test(t.trim()) ? { value: null, text: t } : undefined;
  const s = m[2].replaceAll(",", ""); return { value: (m[1] && m[1] !== "+" ? -1 : 1) * Number(s), digits: (s.split(".")[1] ?? "").length, text: t };
}
export function readPage(html, scope) {
  const f = new Map(), nets = /^Bed nets/.test(scope.campaign), put = (at, m, t) => { const x = t && printed(t); if (x) f.set(`${at}|${m}`, x); };
  const share = nets ? "net_coverage" : "target_achievement", done = nets ? "nets_in_coverage" : "treated_in_coverage", goal = nets ? "target_nets" : "target";
  const title = plain(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? ""), verdict = plain(/class="rd-verdict">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "");
  put(scope.id, share, /reached ([\d.,]+%) of (?:its|their) target/.exec(title)?.[1]);
  const v = /([\d,]+) (?:treatments|nets) of ([\d,]+) planned/.exec(verdict); if (v) { put(scope.id, done, v[1]); put(scope.id, goal, v[2]); }
  for (const [, n, t] of html.matchAll(/<li><span>Cycle (\d)<\/span>[\s\S]*?<b class="num">([\s\S]*?)<\/b>/g)) put(scope.id, `achievement_cycle_${n}`, plain(t));
  const list = /class="rd-sort"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ""; // the places inside this one, each with its share and what is left
  for (const [, href, rest] of list.matchAll(/<li><a href="[^"]*\?place=([^"&]+)">([\s\S]*?)<\/a><\/li>/g)) {
    const place = href.split("/").map(decodeURIComponent).join("/"); put(`${scope.campaign}:${place}`, share, plain(/<b class="num">([\s\S]*?)<\/b>/.exec(rest)?.[1] ?? ""));
    if (!nets) put(`${scope.campaign}:${place}`, "target_gap", /([\d,]+) still to treat/.exec(plain(rest))?.[1]);
  }
  return f;
}
/** Places on the page that say just "Coverage". There are three kinds, so the word alone names none of them. */
export const bareCoverage = (html) => [...new Set([...html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").matchAll(/<(h\d|b|dt|th|span|summary|p|text|a|button|caption|figcaption)\b[^>]*>([^<]*\b[Cc]overage\b[^<]*)</g)].map((m) => plain(m[2])).filter((t) => t.length < 60 && /(?<!(net|population|treatment)\s)\bcoverage\b(?! where)/i.test(t)))];
export async function page(scopes) {
  const figures = new Map(), queries = {}, problems = [], bare = new Set();
  for (const s of scopes.filter((x) => !x.dates && !x.cycle)) {
    const r = await fetch(`${APP}/r/${s.campaign.toLowerCase().replaceAll(" ", "-")}${s.path ? `?place=${s.path.split("/").map(encodeURIComponent).join("/")}` : ""}`, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
    const html = r.ok ? await r.text() : "", got = readPage(html, s); bareCoverage(html).forEach((t) => bare.add(t)); if (!got.size) problems.push(`${s.id}: no figures on the page (${r.status})`);
    for (const [k, v] of got) { figures.set(k, v); if (k.includes(":")) { const [c, rest] = k.split(":"), [place, m] = rest.split("|");
      queries[k] = { kind: "value", measure: m, filters: where({ campaign: c, path: place }).map(([dimension, value]) => ({ dimension, op: "eq", value })) }; } }
  }
  for (const [k, a] of Object.entries(await ask(queries))) if (a.ok) figures.get(k).answer = a.data.rows[0]?.value ?? null; else figures.delete(k);
  return { figures, problems, bare: [...bare] };
}
export { LEVELS };
