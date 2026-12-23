// Many rounds with values drawn from the ranges, and what they have in common.
import { ASSUMPTIONS, COUNTED, DAYS } from "./assumptions.js";
import { chance, KIND, makeWorld } from "./world.js";
import { CASES, runRound } from "./round.js";

/** One value between low and high, most often near `used`. */
function between({ low, used, high }, u) {
  const cut = (used - low) / (high - low);
  return u < cut ? low + Math.sqrt(u * (high - low) * (used - low)) : high - Math.sqrt((1 - u) * (high - low) * (high - used));
}
/** The assumptions for one round: what is in `fixed` stays, everything else is drawn from its range. */
export function drawValues(seed, fixed = {}) {
  const v = Object.fromEntries(Object.keys(ASSUMPTIONS).map((k, i) => [k, fixed[k] ?? between(ASSUMPTIONS[k], chance(seed, KIND.value, i))]));
  for (const k of COUNTED) v[k] = Math.round(v[k]);
  return v;
}
const brief = (round) => { const { state, evenings, ...rest } = round; return rest; };
/** Beside a round, with the same families: each reading delay (it matters to HCM on phones only), and both cases without the rule about helpers. */
function beside(world, values, { hcm, engine }) {
  const other = { newFirst: false };
  return { delays: [0, 1, 2, 3].map((read) => engine.treated - (read === values.read ? hcm : runRound(world, { ...values, read }, "hcm")).treated), plain: { hcm: brief(runRound(world, values, "hcm", other)), engine: brief(runRound(world, values, "engine", other)) } };
}
/** Each round runs once in each case. `days: 1` is the single day, without an evening. `more` adds what `beside` gives. */
export function manyRounds(count, fixed = {}, { first = 1, days = DAYS, rules = {}, more = false } = {}) {
  return Array.from({ length: count }, (_, n) => {
    const seed = first + n, values = drawValues(seed, fixed), world = makeWorld(seed, values, days);
    const cases = Object.fromEntries(Object.keys(CASES).map((c) => [c, brief(runRound(world, values, c, rules))]));
    return { seed, values, ...cases, ...(more ? beside(world, values, cases) : {}) };
  });
}
export const quantile = (list, q) => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b), p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i); };
export const spread = (list) => ({ low: quantile(list, 0.1), middle: quantile(list, 0.5), high: quantile(list, 0.9), mean: list.length ? list.reduce((a, b) => a + b, 0) / list.length : null });
/** The round to show in close-up: among those in which an SMS brings medicine sooner on day 1, the one whose gain is nearest to their middle. Without such a round, among all. */
export function roundToShow(count, fixed = {}) {
  const all = manyRounds(count, { ...fixed, short: 1 }), sooner = all.filter((r) => r.engine.toKnow !== null && r.engine.toKnow < r.hcm.toKnow), pool = sooner.length ? sooner : all, gain = (r) => r.engine.treated - r.hcm.treated;
  const middle = quantile(pool.map(gain), 0.5), best = pool.reduce((a, b) => (Math.abs(gain(b) - middle) < Math.abs(gain(a) - middle) ? b : a));
  return { seed: best.seed, values: best.values, sooner: sooner.length > 0 };
}
const FIGURES = ["treated", "neverBack", "toAct", "lost", "toKnow"];
/** `gain`: the difference between two cases in the same round. Positive is better, whatever the figure. */
export function summary(rounds) {
  const of = (f) => spread(rounds.map(f).filter((x) => x !== null)), out = { rounds: rounds.length };
  for (const c of Object.keys(CASES)) out[c] = Object.fromEntries(FIGURES.map((k) => [k, of((r) => r[c][k])]));
  const gain = (better, than) => ({
    ...Object.fromEntries(FIGURES.map((k) => [k, of((r) => (r[than][k] === null || r[better][k] === null ? null : (k === "treated" ? 1 : -1) * (r[better][k] - r[than][k])))])),
    more: rounds.filter((r) => r[better].treated > r[than].treated).length, same: rounds.filter((r) => r[better].treated === r[than].treated).length, fewer: rounds.filter((r) => r[better].treated < r[than].treated).length,
  });
  const plain = (k, sign) => of((r) => sign * (r.plain.engine[k] - r.plain.hcm[k])), more = rounds[0]?.plain && { delays: [0, 1, 2, 3].map((read) => ({ read, treated: of((r) => r.delays[read]) })), plain: { treated: plain("treated", 1), neverBack: plain("neverBack", -1) } };
  return { ...out, ...more, phones: gain("hcm", "paper"), ours: gain("engine", "hcm") }; // only `ours` is the engine's
}
