// Break one rule at a time and see that a check notices. A fault whose text is no longer in the code fails too, so this list can't go stale.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS } from "./checks.mjs";
import { load } from "./load.mjs";

const FAULTS = [
  ["chance isn't fixed by the seed", "world.js", "return (h >>> 0) / 4294967296;", "return Math.random();"],
  ["the seed is ignored", "world.js", "let h = seed ^ 0x9e3779b9;", "let h = 0x9e3779b9;"],
  ["the shortage in Belozu starts any day", "world.js", "t === first ? 0 : someDay(t)", "someDay(t)"],
  ["an SMS gets out without signal", "team.js", "sms && task.signal < v.sms", "sms"],
  ["the engine is quicker than a call", "team.js", 'return { knows: empty + MESSAGE, how: "sms" }', 'return { knows: empty, how: "sms" }'],
  ["today nobody can phone", "team.js", "if (works && task.signal < v.phone)", "if (false)"],
  ["a flat phone still sends", "team.js", "phone.flat < v.flat && phone.at <= empty", "false"],
  ["a phone that goes flat later is dead all day", "team.js", "phone.flat < v.flat && phone.at <= empty", "phone.flat < v.flat"],
  ["walking to the hub takes no time", "team.js", "return { knows: empty + walk", "return { knows: empty"],
  ["with the engine the hub decides at once", "team.js", "s.knows + v.decide", "s.knows + (sms ? 0 : v.decide)"],
  ["the rider needs no time to get ready", "team.js", "decided + v.ready + (km / v.ride) * 60", "decided + (km / v.ride) * 60"],
  ["nobody can carry it back", "team.js", "Math.max(decided, s.empty + walk) + walk", "Infinity"],
  ["waiting costs one person's time only", "team.js", "((until - now) * task.workers) / 60", "(until - now) / 60"],
  ["teams work until the evening and fly home", "team.js", "stop: BACK - walk", "stop: BACK"],
  ["out and refused use up medicine", "team.js", 'if (fate === "treated") { bag--; r.treated++; }', 'bag--; if (fate === "treated") r.treated++;'],
  ["on a second visit everybody is at home", "team.js", "(second ? home.again < v.again : home.out < v.out)", "(!second && home.out < v.out)"],
  ["second visits cost no time", "team.js", "now += each;", "if (!second) now += each;"],
  ["helpers lose no time", "team.js", "start + (task.late ?? 0)", "start"],
  ["helpers appear from nowhere", "plan.js", " workers[give[1]] -= n;", ""],
  ["second visits keep people back", "plan.js", "if (newFirst) move(", "if (false) move("],
  ["phones that sent nothing count as a slow day", "plan.js", "(d.visits * d.workers) / (d.workers - d.flat)", "d.visits"],
  ["the engine sees paper", "round.js", "engine: { sms: true, lag: () => 0", "engine: { sms: true, lag: (v) => v.read"],
  ["phones are read by somebody at once", "round.js", "hcm: { sms: false, lag: (v) => v.read", "hcm: { sms: false, lag: () => 0"],
  ["paper is there the same evening", "round.js", "v.paper + v.read", "v.read"],
  ["nobody has to read the paper", "round.js", "v.paper + v.read", "v.paper"],
  ["the engine acts without a yes", "round.js", "how.asks && chance(world.seed, KIND.yes, day) >= v.yes", "false"],
  ["flat phones upload all the same", "round.js", "flatLate && day + lag + 1 > e", "false"],
  ["only the engine hears of problems by word of mouth", "round.js", "< v.word)", "< (how.asks ? v.word : 0))"],
  ["the hub always has medicine", "round.js", "if (medicine && !state[i].refilled) {", "if (!state[i].refilled) {"],
  ["teams go back by themselves only with the engine", "round.js", "t.self < v.self", "(how.asks && t.self < v.self)"],
  ["a family that was visited again still counts as never revisited", "round.js", "if (gone) s.out = s.out.filter((h) => !gone.has(h));", ""],
  ["a problem that is never solved is left out", "round.js", "(p.solved ?? world.days) - p.from", "(p.solved ?? p.from) - p.from"],
  ["the best round is shown", "many.js", "quantile(pool.map(gain), 0.5)", "quantile(pool.map(gain), 1)"],
  ["every reading delay counts as the drawn one", "many.js", "{ ...values, read }", "values"],
  ["the price of the rule is hidden", "many.js", "const other = { newFirst: false };", "const other = {};"],
  ["a fixed assumption is drawn anyway", "many.js", "fixed[k] ?? between", "between"],
  ["only good rounds are counted", "many.js", "r[better].treated < r[than].treated", "false"],
  ["our gain includes that of the phones", "many.js", 'ours: gain("engine", "hcm")', 'ours: gain("engine", "paper")'],
];
/** The name of the first check that complains. Those by hand come first: they are quick. */
const complaint = (sim) => Object.entries(CHECKS).sort(([a], [b]) => b.startsWith("by hand") - a.startsWith("by hand")).find(([, run]) => { try { run(sim); return false; } catch { return true; } })?.[0];
test("without a fault no check complains", async () => assert.equal(complaint(await load()), undefined));
for (const [name, file, from, to] of FAULTS) test(`found: ${name}`, async () => assert.ok(complaint(await load({ file, from, to })), "no check noticed it"));
