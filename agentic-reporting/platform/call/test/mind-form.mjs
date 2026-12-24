// The test set once more, but with the definitions the chat really makes for each person (test/mind-set.mjs has a small one of its own). Costs money, like there:
//   ANTHROPIC_API_KEY=<your key> MIND_SPEND=<existing file> node test/mind-form.mjs <folder of definitions, one <who>.json each> <questions.json>
// questions: [{ who, ask, want: { figure, places, from, to, whole } | { question: true } }]. The figures themselves are made up here; only the choosing is tested.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeMind } from "../lib/mind.mjs";
import { judge, SET, toolsFor } from "./mind-set.mjs";

const [forms, questions] = process.argv.slice(2), form = (who) => JSON.parse(readFileSync(join(forms, `${who}.json`), "utf8")), SAY = "That is the figure.";
const mind = makeMind({ key: process.env.ANTHROPIC_API_KEY, spendFile: process.env.MIND_SPEND, limitMs: 15000 }), all = [];
async function one(name, input, who, check) {
  const seen = [], tools = { ...toolsFor(false, seen), figures: { tool: form(who), ask: async (q) => { seen.push({ figures: q }); return { ok: true, text: SAY, numbers: [] }; } } };
  let wrong, r; try { r = await mind.turn({ ...input, tools }); wrong = check(r, seen); } catch (e) { r = e; wrong = [`${e.code}: ${e.message} ${e.answer ?? ""}`]; }
  all.push({ part: name, ms: r.ms, usd: r.usd, right: !wrong.length });
  if (wrong.length) console.log(`${name}: ${input.text}\n   !! ${wrong.join(" | ")}\n   -> ${JSON.stringify({ report: r.report, say: r.say, asked: seen[0]?.figures })}`);
}
for (const q of JSON.parse(readFileSync(questions, "utf8"))) await one("figures", { kind: "out", text: q.ask, turns: [], places: [] }, q.who, (r, seen) => {
  const got = seen[0]?.figures, w = q.want, x = []; if (r.report) x.push("taken as a report"); if (!got) return [...x, "not looked up"];
  if (w.question) return got.question ? x : [...x, "no question"];
  if (got.figure !== w.figure) x.push(`figure ${got.figure}`); if (got.question) x.push("a question, too");
  if (!w.places.includes(got.place.toLowerCase().replace(/ (?:ward|district|state)$/, ""))) x.push(`place ${got.place}`); if (!w.whole && (got.from_day !== w.from || got.to_day !== w.to)) x.push(`days ${got.from_day} to ${got.to_day}`);
  return x;
});
for (const c of SET) { const want = { ...c.want }; if (want.look === "figures") { delete want.say; delete want.asks; }
  await one(c.group, { kind: c.kind, text: c.text, turns: c.turns, draft: c.draft ?? null, brief: c.brief ?? null, places: ["Belozu", "Belepim", "Umbelasu"] }, "supervisor-belozu", (r, seen) => judge({ ...c, want }, r, seen)); }
mind.close();
const ms = all.map((r) => r.ms).sort((a, b) => a - b), usd = all.reduce((a, r) => a + r.usd, 0), n = (f) => all.filter(f).length;
console.log(`figures ${n((r) => r.part === "figures" && r.right)} of ${n((r) => r.part === "figures")}, the rest ${n((r) => r.part !== "figures" && r.right)} of ${n((r) => r.part !== "figures")}, middle ${ms[ms.length >> 1]} ms, 9 of 10 within ${ms[Math.floor(ms.length * 0.9)]} ms, slowest ${ms.at(-1)} ms, over 2 s: ${ms.filter((x) => x > 2000).length}, ${(usd / all.length).toFixed(6)} USD a turn`);
