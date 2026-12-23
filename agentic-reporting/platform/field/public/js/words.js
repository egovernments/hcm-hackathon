// How values are written, and the sentences that depend on the result.
export const whole = (n) => Math.round(n).toLocaleString("en-GB").replace("-", "−").replace(/^−0$/, "0");
export const tenth = (n) => (Math.round(n * 10) / 10).toFixed(1).replace("-", "−").replace("−0.0", "0.0");
export const percent = (x) => `${Math.round(x * 100)}%`;
export const clock = (m) => { const t = Math.round(m); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
export const lasting = (m) => { const t = Math.round(m), h = Math.floor(t / 60); return [h && `${h} h`, (t % 60 || !h) && `${t % 60} min`].filter(Boolean).join(" "); };
export const range = (s, write = whole) => { const [a, b] = [write(s.low), write(s.high)]; return a === b ? a : `${a} to ${b}`; };
export const count = (n, one, many = `${one}s`) => `${whole(n)} ${n === 1 ? one : many}`;
export const later = (n) => (n === 0 ? "the same evening" : `${count(n, "day")} later`);
export const value = (a, v) => (a.unit === "%" ? percent(v) : a.unit === "teams" ? whole(v) : a.unit === "days" ? count(v, "day") : `${Math.round(v * 10) / 10} ${a.unit}`);
export const valueRange = (a) => (a.unit === "%" ? `${Math.round(a.low * 100)}–${percent(a.high)}` : a.unit === "teams" ? `${a.low}–${a.high}` : `${a.low}–${a.high} ${a.unit}`);

/** What the engine adds, in one or two sentences. `s`: a summary of many rounds. */
const side = (n) => (Math.round(n) < 0 ? `${whole(-n)} fewer` : Math.round(n) === 0 ? "none" : `${whole(n)} more`);
export const between = (g) => (Math.round(g.low) === Math.round(g.high) ? side(g.low) : Math.round(g.low) >= 0 ? `between ${whole(g.low)} and ${whole(g.high)} more` : `between ${side(g.low)} and ${side(g.high)}`);
export function answer(s) {
  const g = s.ours.treated, n = Math.round(g.middle), often8 = ` In 8 of 10 rounds: ${between(g)}.`;
  if (n > 0) return `On top of HCM on phones, about ${whole(n)} more children treated in four days, of 4,436 planned visits.${often8}`;
  return `With these settings the engine adds nothing to HCM on phones${n ? `: about ${whole(-n)} fewer children treated` : ""}.${often8}`;
}
export const short = (s) => { const n = Math.round(s.ours.treated.middle); return n > 0 ? `The engine adds about ${whole(n)} children.` : "The engine adds nothing."; };
export const often = (g, rounds) => { const p = (n) => whole((100 * n) / rounds); return `Of 100 rounds, ${p(g.more)} end with more children treated, ${p(g.same)} with the same number and ${p(g.fewer)} with fewer.`; };
