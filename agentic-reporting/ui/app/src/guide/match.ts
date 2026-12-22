// Typed questions, matched to the catalogue by words. No model, no network: it runs on the phone.
import type { Ask, CatReport, MeasureInfo, Place } from "./types.ts";
import { fill } from "./strings.ts";
import { lead, whyNot, areaFilter, byChoices, dLabel, dim, pickable, mLabel, mPlain, measure, newAsk, qText, vLabel, type Ctx } from "./ask.ts";

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+ ]+/g, " ").replace(/\s+/g, " ").trim();
const stem = (w: string) => w.length > 4 ? w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") : w;
const same = (a: string, b: string) => a === b || (a.length > 3 && stem(a) === stem(b)) || (a.length > 5 && b.length > 5 && Math.abs(a.length - b.length) < 2 && oneOff(a, b));
function oneOff(a: string, b: string) { let i = 0; while (a[i] === b[i] && i < a.length) i++; let j = 0; while (a.at(-1 - j) === b.at(-1 - j) && j < a.length - i) j++; return Math.max(a.length, b.length) - i - j <= 1; }
export type Suggestion = { kind: "ask"; label: string; ask: Ask } | { kind: "report"; label: string; key: string };
export type Match = { q: string; ask?: Ask; report?: string; matched: string[]; ignored: string[]; later?: string; past?: boolean; cant?: string; unsure?: string; others: Suggestion[] };

export function match(c: Ctx, q: string, home: Place | null, campaign?: string): Match {
  const text = norm(q), stop = new Set(c.s.stop.map(norm)), words = text.split(" ").filter(Boolean), used = new Set<string>();
  const content = words.filter((w) => !stop.has(w));
  const hit = (hay: string) => { const hs = norm(hay).split(" "); return content.filter((w) => hs.some((h) => same(w, h))); };

  // When, where and how to split come out first, so they don't count as the topic.
  let time: string | undefined; for (const [k, re] of Object.entries(c.s.timeWords)) { const r = new RegExp(`\\b(${norm2(re)})`).exec(text); if (r) { time = k; r[0].split(" ").forEach((w) => used.add(w)); break; } }
  const cy = /\b(?:cycle|round|tour) (\d)\b/.exec(text), past = new RegExp(`\\b(${norm2(c.s.pastWords)})\\b`).exec(text); 
  if (cy) { const v = c.m.dims.find((d) => d.role === "cycle")?.values?.find((v) => v.endsWith(cy[1])); if (v) { time = `cycle:${v}`; cy[0].split(" ").forEach((w) => used.add(w)); } }
  let area: Place | null = home, by: string | undefined, areaWords: string[] = [];
  outer: for (const d of c.m.dims.filter((d) => d.role === "place" && !d.coded).sort((a, b) => a.level! - b.level!)) for (const v of Object.keys(c.m.places[d.key] ?? {})) { const n = norm(vLabel(c, d.key, v)); if (n.length > 2 && new RegExp(`\\b${n}\\b`).test(text)) { area = { dim: d.key, value: v }; areaWords = n.split(" "); break outer; } }
  areaWords.forEach((w) => used.add(w));
  // A place outside this person's area: say so, never answer for another place as if it were that one.
  const far = area === home ? c.m.elsewhere?.find((v) => { const n = norm(v); return n.length > 2 && new RegExp(`\\b${n}\\b`).test(text); }) : undefined;
  if (far) { const x = pickable(c.m).map((x) => ({ x, n: hit(mLabel(c, x) + " " + x.synonyms.join(" ")).length })).sort((a, b) => b.n - a.n)[0], k = x?.n ? x.x : lead(c, home), here = home ? vLabel(c, home.dim, home.value) : "";
    return { q, matched: [], ignored: [], unsure: fill(c.s.type.outside, { own: here, x: far }), others: [{ kind: "ask", label: `${mLabel(c, k)}, ${here}`, ask: newAsk(c, k.key, home && areaFilter(c.m, k.dims, home) ? home : null, { campaign }) }] }; }
  for (const d of c.m.dims) { if (d.role === "time" || d.role === "check" || d.role === "id" || d.coded) continue; const names = [dLabel(c, d), d.label, ...(d.role === "place" && d.level === 5 ? ["areas", "area", "places"] : []), ...(d.role === "team" ? ["team", "teams"] : [])]; const w = words.find((w) => !areaWords.includes(w) && names.some((n) => norm(n).split(" ").some((h) => h.length > 3 && same(w, h)))); if (w && !by) { by = d.key; used.add(w); } }
  if (/\b(trend|daily|day by day|each day|every day|over time|jour par jour|evolution)\b/.test(text)) { by = "day"; words.filter((w) => /trend|daily|day|time|jour|evolution/.test(w)).forEach((w) => used.add(w)); }

  const score = (x: MeasureInfo) => { const a = hit(mLabel(c, x) + " " + x.label), b = hit((c.s.words[x.key] ?? "") + " " + x.synonyms.join(" ")), d = hit(mPlain(c, x)); const all = new Set([...a, ...b, ...d]); return { x, words: [...all], n: a.length * 3 + b.length * 2.5 + d.length * 0.6 + (all.size ? all.size / Math.max(1, content.length) : 0) }; };
  const live = pickable(c.m).map(score).filter((r) => r.n > 0).sort((a, b) => b.n - a.n), later = c.m.measures.filter((x) => x.availability !== "now").map(score).filter((r) => r.n >= 3).sort((a, b) => b.n - a.n)[0];
  const reps = c.m.questions.map((k) => ({ k, r: c.m.reports.find((r) => r.key === k.report) })).filter((k): k is { k: typeof k.k; r: CatReport } => !!k.r && k.r.availability === "now")
    .map((k) => ({ ...k, words: hit(`${qText(c, k.k)} ${k.k.ask} ${k.r.title} ${k.r.answers}`), exact: norm(qText(c, k.k)) === text || norm(k.k.ask) === text })).map((k) => ({ ...k, n: k.exact ? 99 : hit(`${qText(c, k.k)} ${k.k.ask}`).length * 2 + k.words.length * 0.5 })).filter((k) => k.n > 0).sort((a, b) => b.n - a.n);

  const mk = (x: MeasureInfo) => newAsk(c, x.key, area && areaFilter(c.m, x.dims, area) ? area : null, { ...(time ? { time } : {}), campaign, ...(by && (by === "day" || byChoices(c, x, area).ok.some((b) => b.key === by) || dim(c.m, by)) ? { by } : {}) });
  const others: Suggestion[] = [], push = (s: Suggestion) => { if (!others.some((o) => o.label === s.label)) others.push(s); };
  const best = live[0], rep = reps[0], out: Match = { q, matched: [], ignored: [], others };
  // "Which district did worst?" names no number. It means the main one, split by that place; never a count that happens to share a word.
  const RANK = /^(worst|best|lowest|highest|behind|ahead|poorest|top|bottom|weakest|strongest|well|badly|better|worse|most|least|did|do|does|doing|perform|performed|performing|pire|pires|meilleur|meilleurs|moins|plus)$/, topic = content.filter((w) => !RANK.test(w) && !used.has(w));
  if (words.some((w) => /^(worst|best|lowest|highest|behind|poorest|weakest|strongest|pire|pires|meilleur|meilleurs)$/.test(w)) && !topic.some((w) => live.some((r) => r.n >= 2.5 && r.words.includes(w)))) {
    const x = lead(c, area), can = byChoices(c, x, area).ok, d = by ? dim(c.m, by) : undefined, sure = !by || can.some((b) => b.key === by), places = can.filter((b) => dim(c.m, b.key)?.role === "place");
    content.filter((w) => RANK.test(w)).forEach((w) => used.add(w)); out.matched = [...used];
    if (sure && (by || places[0])) out.ask = newAsk(c, x.key, area && areaFilter(c.m, x.dims, area) ? area : null, { ...(time ? { time } : {}), campaign, by: by ?? places[0].key });
    else { if (d) out.unsure = fill(c.s.type.oneOnly, { by: dLabel(c, d).toLowerCase(), area: area ? vLabel(c, area.dim, area.value) : "" });
      for (const b of [...places, ...can.filter((b) => !places.includes(b) && b.key !== "total")].slice(0, 3)) others.push({ kind: "ask", label: `${mLabel(c, x)}, ${b.label}`, ask: newAsk(c, x.key, area, { by: b.key }) }); }
    out.others = others.slice(0, 3); out.ignored = topic; return out;
  }
  const strong = best && best.n >= 2.5;
  if (later && (!best || later.n > best.n)) out.later = mLabel(c, later.x);
  else if (rep?.exact || (rep && rep.n >= 4 && (!strong || rep.n > best.n * 1.6))) { out.report = rep.r.key; rep.words.forEach((w) => used.add(w)); out.matched = rep.words; }
  else if (strong) { const d = by && by !== "day" ? dim(c.m, by) : undefined;
    if (d && !byChoices(c, best.x, area).ok.some((b) => b.key === by)) { const code = best.x.no[d.key]; if (code) out.cant = fill(c.s.type.cant, { x: mLabel(c, best.x), by: dLabel(c, d), why: whyNot(c, code) }); }
    out.ask = mk(best.x); best.words.forEach((w) => used.add(w)); out.matched = [...used]; }
  for (const r of live.slice(out.ask ? 1 : 0, 4)) push({ kind: "ask", label: mLabel(c, r.x), ask: mk(r.x) });
  for (const r of reps.slice(out.report ? 1 : 0, 3)) push({ kind: "report", label: qText(c, r.k), key: r.r.key });
  if (!others.length && !out.ask && !out.report) { for (const k of ["target_achievement", "success_rate", "undelivered"]) { const x = measure(c.m, k); if (x?.example) push({ kind: "ask", label: mLabel(c, x), ask: mk(x) }); } const r = c.m.reports.find((r) => r.availability === "now"); if (r) push({ kind: "report", label: r.answers || r.title, key: r.key }); }
  out.others = others.slice(0, 4); out.past = !!past;
  if (past) { const gone = new Set([...past[0].split(" "), "last", "this"]); out.matched = out.matched.filter((w) => !gone.has(w)); gone.forEach((w) => used.add(w)); }
  out.ignored = content.filter((w) => ![...used].some((u) => same(u, w))); return out;
}
const norm2 = (re: string) => re.split("|").map(norm).join("|");
