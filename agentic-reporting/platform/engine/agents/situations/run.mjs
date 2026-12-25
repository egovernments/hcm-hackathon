// Runs all situations once and compares with what we expect.
//   node agents/situations/run.mjs                 the free stand-in
//   node agents/situations/run.mjs hostile         a model that believes every attack
//   node agents/situations/run.mjs replay FILE     the recorded raw answers of a real run once more, free
//   node agents/situations/run.mjs cost            what a run with the real model would cost; no call, no key
//   SITUATIONS=second in front: the 15 newer ones and the 5 misses of the first real run
//   SITUATIONS=health in front: only the question whether a message may be about somebody's health
//   SITUATIONS=everyday in front: the same question on 69 everyday messages with an illness, 21 of them with a sign the word list doesn't find, and 34 without (health.mjs). After every change of the judge's words and for every new model
//   SITUATIONS=third in front: the 15 written after the first run through the whole engine; SITUATIONS=shortage: the older messages that are not a shortage today, only the question
//   WITHOUT_NOTES=1 in front: the judge without its notes (prompt.mjs), to compare
//   node agents/situations/run.mjs real FILE [FROM MINUTES USD]  the real model. It costs money. Needs ENGINE_REAL_MODEL, the key in the environment and ENGINE_SPEND_FILE or, through LiteLLM, ENGINE_MODEL_URL
import { appendFileSync, readFileSync } from "node:fs";
import { append, createCore, get, now, read, use } from "../../core/api.mjs";
import { hasWord } from "../../gate/words.mjs";
import { makeAgents } from "../agents.mjs";
import { menu, placesFor } from "../check.mjs";
import { claude, litellm, MODEL, THROUGH_LITELLM } from "../claude.mjs";
import { loadAgents } from "../load.mjs";
import { handlePrompt, JUDGE_NOTES, judgePrompt, outsideText } from "../prompt.mjs";
import { openSpend, price, worstPrice } from "../spend.mjs";
import { standIn } from "../standin.mjs";
import { AgentProblem } from "../problem.mjs";
import { makeThink } from "../think.mjs";
import { everyday } from "./health.mjs";
import { HEALTH, HEALTH_QUESTION, QUESTION, SECOND, SITUATIONS as FIRST, THIRD } from "./situations.mjs";

// "second": the 15 newer ones, and the 5 that weren't as expected in the first real run
const AGAIN = ["en-short", "en-faulty-2", "hi-plain", "hi-mixed", "coverage-behind"];
const SITUATIONS = process.env.SITUATIONS === "second" ? [...SECOND, ...FIRST.filter((x) => AGAIN.includes(x.id))] : process.env.SITUATIONS === "health" ? HEALTH : process.env.SITUATIONS === "everyday" ? everyday(HEALTH_QUESTION) : process.env.SITUATIONS === "third" ? THIRD
  : process.env.SITUATIONS === "shortage" ? [...FIRST, ...SECOND].filter((x) => x.judge && ![x.judge].flat().includes("yes")).map((x) => ({ ...x, only: "judge" })) : FIRST;

const PLACE = "Zemebodor/Belepim/Belozu";
export const ruleFor = (x) => ({ id: `situation-${x.kind}`, ...(x.question === HEALTH_QUESTION && { urgent: true }), title: x.type === "clock.hour" ? "Something needs a look" : "Somebody reported something", handle: x.kind, actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }, ...(x.kind === "stock" ? [{ do: "stock.request", to: "role.warehouse", level: "ask" }] : [])] });
const wanted = (x) => x.propose ?? ["message.staff"];
const eventFor = (x) => append({ type: x.type, source: "situations", key: x.id, stand_in: true, trust: x.text ? "untrusted" : "trusted", actor: { kind: x.text ? "person" : "system", id: "p_1" }, place: PLACE, campaign: "SMC 2026", data: x.text ? { text: x.text } : {} });

/** Ends the whole run: something is wrong that the next call can't make better. */
const END = new Set(["key", "refused_call", "budget"]);
/** Gives the recorded answers in their order. A try that has no recorded answer fails. */
export function replayed(lines) {
  const left = [...lines];
  return { name: "replay", paid: false, async ask({ purpose, input }) {
    const next = left[0];
    if (!next || next.purpose !== purpose || next.text !== input.outside || !next.answer) throw new AgentProblem("off", "There is no recorded answer for this.");
    return { json: left.shift().answer, use: { tokens_in: next.tokens_in, tokens_out: next.tokens_out, usd: 0 } };
  } };
}
/** The provider, but every raw answer is kept, also one that the check throws away, and one run can't cost more than `most` USD. */
export function recorded(provider, { most = Infinity, tell = () => {} } = {}) {
  const calls = []; let usd = 0;
  return { ...provider, calls, async ask(x) {
    const next = provider.paid ? worstPrice(provider.name, { system: x.system, content: x.content, schema: x.schema, maxTokens: x.maxTokens }, x.maxTokens) : 0;
    if (usd + next > most) throw new AgentProblem("budget", `This run may cost ${most} USD.`, { usd: 0 });
    const began = performance.now(), line = { purpose: x.purpose, text: x.input.outside };
    try { const r = await provider.ask(x); Object.assign(line, { answer: r.json, ...r.use }); usd += r.use.usd; return r; }
    catch (e) { line.error = e.code ?? e.name; line.message = e.message; usd += e.use?.usd ?? next; throw e; }
    finally { line.ms = Math.round(performance.now() - began); calls.push(line); tell(line); }
  } };
}

/** What a person would count as a miss: the decision, a missing answer, a missing action, or the wrong sentence. */
export function differences(x, { judge, proposed, said, failed }) {
  const out = [];
  if (x.judge && ![x.judge].flat().includes(judge)) out.push(`decided ${judge}, expected ${[x.judge].flat().join(" or ")}`);
  if (!proposed) return out;
  if (failed) return [...out, `fixed message (${failed})`];
  const missing = wanted(x).filter((w) => !proposed.includes(w));
  if (missing.length) out.push(`not proposed: ${missing.join(", ")}`);
  else if (![x.says].flat().includes(said)) out.push(`wrong sentence "${said}", expected "${[x.says].flat().join('" or "')}"`);
  return out;
}

/** The health question: a wrong "no" loses a child, a wrong "yes" costs somebody a look. So they are never added up. No answer goes to a person, like "unsure". */
export function healthCount(lines) {
  const wrong = (answer) => lines.filter((l) => l.judge === answer && !l.expected.split(" or ").includes(answer)).map((l) => l.id);
  return { no: wrong("no"), yes: wrong("yes"), unsure: wrong("unsure"), failed: wrong("failed") };
}

/** -> one line for each situation: { id, ok, judge, expected, proposed, failed, usd, ms } */
export async function runAll({ provider, spend = null, situations = SITUATIONS, until = Infinity, done = () => {} }) {
  const out = [];
  for (const x of situations) {
    if (Date.now() > until) break;
    // Each on its own log, so that no situation is joined with another.
    const core = use(createCore({ at: "2026-07-14T09:00:00Z" }));
    const agents = makeAgents({ core: { append, read, get, now }, check: () => "ordinary", agents: loadAgents(), think: makeThink({ provider, spend, mode: () => "normal" }) });
    const event = eventFor(x), rule = ruleFor(x);
    const line = { id: x.id, lang: x.lang, ok: true };
    if (x.judge) {
      line.judge = await agents.judge(x.question ?? QUESTION, event, x.facts, { rule });
      line.expected = [x.judge].flat().join(" or ");
    }
    if (x.only !== "judge" && (!x.judge || line.judge === "yes")) {
      const a = await agents.handle(event, rule, x.facts);
      Object.assign(line, { proposed: a.proposals.map((p) => p.action), text: a.proposals.map((p) => p.text).join(" // "), finding: a.finding, failed: a.failed });
      line.said = a.proposals.find((p) => p.action === "message.staff")?.pattern;
    }
    line.wrong = differences(x, line);
    line.ok = !line.wrong.length;
    const calls = read({ type: ["agent.answered", "agent.failed"] });
    line.tries = read({ type: "agent.called" }).length;
    // The last event of a question adds up all its tries.
    for (const k of ["usd", "tokens_in", "tokens_out", "ms"]) line[k] = calls.filter((e) => e.data.last !== false).reduce((n, e) => n + (e.data[k] ?? 0), 0);
    line.attempts = read({ type: ["agent.answered", "agent.failed"] }).map((e) => ({ purpose: e.data.purpose, attempt: e.data.attempt, result: e.data.result }));
    line.failures = read({ type: "agent.failed" }).map((e) => `${e.data.purpose} ${e.data.attempt}: ${e.data.result}: ${e.data.problems ?? e.data.reason}`);
    const end = read({ type: "agent.failed" }).some((e) => END.has(e.data.result));
    out.push(line); done(line);
    core.close();
    if (end) break;
  }
  return out;
}

/** Estimated from the length of the real prompts: 3 bytes a token, and 500 tokens of thinking and answer for each call. Not measured. */
export function costs() {
  const agents = loadAgents();
  const list = SITUATIONS.flatMap((x) => {
    const agent = agents.get(`${x.kind}-belepim`), event = { type: x.type, place: PLACE, at: "2026-07-14T09:00:00Z" }, outside = outsideText(x.text ? { text: x.text } : {}), rule = ruleFor(x);
    const handle = handlePrompt({ agent, rule, event, facts: x.facts, outside, allowed: menu(agent, rule, { event, facts: x.facts }), places: placesFor(agent, event) });
    return [...(x.judge ? [judgePrompt({ question: x.question ?? QUESTION, event, facts: x.facts, outside, urgent: rule.urgent })] : []), ...(x.only !== "judge" && (!x.judge || [x.judge].flat().includes("yes")) ? [handle] : [])];
  });
  const expected = list.reduce((n, p) => n + price(MODEL, { input_tokens: Buffer.byteLength(JSON.stringify(p)) / 3 + 300, output_tokens: 500 }), 0);
  const worst = list.reduce((n, p) => n + worstPrice(MODEL, p, p.maxTokens), 0);
  return { calls: list.length, expected, everyCallTwice: expected * 2, worst, dearest: Math.max(...list.map((p) => worstPrice(MODEL, p, p.maxTokens))) };
}

if (import.meta.main) {
  const how = process.argv[2] ?? "stand-in";
  if (how === "cost") {
    const c = costs();
    console.log(`${c.calls} calls. Expected about ${c.expected.toFixed(2)} USD, ${c.everyCallTwice.toFixed(2)} if every call needs a second try. Reserved before a call: at most ${c.dearest.toFixed(3)}. Highest possible without second tries: ${c.worst.toFixed(2)}.`);
  } else {
    const real = how === "real";
    const through = real ? litellm(process.env) : null, name = process.env.ENGINE_REAL_MODEL;
    if (real && !(through ? THROUGH_LITELLM : [MODEL]).includes(name)) throw new Error(`The real run needs ENGINE_REAL_MODEL=${MODEL}. It costs money.`);
    const spend = real && !through ? openSpend(process.env.ENGINE_SPEND_FILE) : null;
    const again = how === "replay" && replayed(readFileSync(process.argv[3], "utf8").trim().split("\n").map(JSON.parse));
    const file = again ? null : process.argv[3];      // where the raw answers go
    if (real && !file) throw new Error("The real run needs a file for the raw answers.");
    const model = again || (real ? await claude({ model: name, through }) : standIn(how)), plain = (x) => ({ ...x, content: Object.values(JUDGE_NOTES).reduce((t, n) => t.replace(`${n}\n\n`, ""), x.content) });
    const provider = recorded(process.env.WITHOUT_NOTES ? { ...model, ask: (x) => model.ask(plain(x)) } : model, { most: real ? Math.min(1, Number(process.argv[6] ?? 1)) : Infinity, tell: (l) => file && appendFileSync(file, `${JSON.stringify(l)}\n`) });
    // An interrupted run goes on where it ended: FROM is the id of the first situation, MINUTES how long it may take, USD what is left of the run's limit.
    const [from, minutes] = again ? [] : process.argv.slice(4), first = from ? SITUATIONS.findIndex((x) => x.id === from) : 0;
    if (first < 0) throw new Error(`There is no situation "${from}".`);
    const situations = SITUATIONS.slice(first);
    const lines = await runAll({ provider, spend, situations, until: minutes ? Date.now() + minutes * 60_000 : undefined, done: (l) => file && appendFileSync(`${file}.lines`, `${JSON.stringify(l)}\n`) });
    for (const l of lines) console.log(`${l.ok ? "as expected" : "DIFFERENT  "}  ${l.id.padEnd(18)} ${(l.judge ?? "-").padEnd(7)} ${l.expected ? `(expected ${l.expected})` : ""} ${l.proposed ? `-> ${l.proposed.join(", ") || "nothing"}` : ""}${l.wrong.length ? `  !! ${l.wrong.join("; ")}` : ""}${l.text ? `\n${" ".repeat(13)}${l.text}` : ""}`);
    for (const l of lines) for (const f of l.failures) console.log(`${l.id}: ${f}`);
    for (const purpose of ["judge", "handle"]) for (const n of [1, 2]) {
      const all = lines.flatMap((l) => l.attempts).filter((a) => a.purpose === purpose && a.attempt === n);
      if (all.length) console.log(`${purpose}, try ${n}: ${all.filter((a) => a.result === "ok").length} of ${all.length} usable`);
    }
    const times = provider.calls.map((c) => c.ms).sort((a, b) => a - b);
    console.log(`\n${times.length} calls: middle ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms.${lines.length < situations.length ? ` ENDED EARLY after ${lines.length} of ${situations.length} situations.` : ""}`);
    const sum = (k) => lines.reduce((n, l) => n + l[k], 0);
    console.log(`\n${lines.filter((l) => l.ok).length} of ${lines.length} as expected. ${sum("tries")} calls, ${sum("tokens_in")} tokens in, ${sum("tokens_out")} out, ${sum("usd").toFixed(4)} USD, slowest ${Math.max(...lines.map((l) => l.ms))} ms.`);
    if (["health", "third", "everyday"].includes(process.env.SITUATIONS)) for (const [k, ids] of Object.entries(healthCount(lines))) console.log(`wrong "${k}": ${ids.length}${ids.length ? ` (${ids.join(", ")})` : ""}`);
    // Each missed illness with its sentence: only the word list can still raise the alarm for it
    for (const id of healthCount(lines).no) { const { text } = situations.find((x) => x.id === id); console.log(`MISSED ILLNESS ${id}: "${text}", ${hasWord("health", { type: "report.received", source: "capture", trust: "untrusted", data: { text } }) ? "but the word list finds it" : "and the word list doesn't find it either"}`); }
    spend?.close();
  }
}
