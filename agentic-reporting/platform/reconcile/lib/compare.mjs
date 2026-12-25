// Sets what every place says beside the data service's answer. A figure is { value, digits?, text? }: `digits` when the place only prints it, rounded.
const none = (v) => v === null || v === undefined;
const LIMITS = [0.7, 0.95, 1];
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** "same", or what is wrong. `percent`: printed figures are percentages of 100, the answer is a share of 1. */
export function judge(answer, got, percent) {
  if (none(answer) !== none(got.value)) return none(answer) ? (got.value === 0 ? "0 where the data service says no figure" : "a figure where the data service has none") : answer === 0 ? "nothing where the data service says 0" : "nothing where the data service has a figure";
  if (none(answer)) return "same";
  if (got.digits === undefined) return close(answer, got.value) ? "same" : "another number";
  const scale = percent ? 100 : 1;
  if (percent && LIMITS.some((l) => answer < l - 1e-9 && got.value >= l * 100)) return "rounded up to a limit it didn't reach";
  if (percent && LIMITS.some((l) => answer < l && got.value < l * 100 && l * 100 - got.value <= 10 ** -got.digits + 1e-9 && l - answer < 0.5 * 10 ** (-got.digits - 2))) return "same"; // 69.96% is written 69.9%: a share never rounds up to a limit
  return Math.abs(answer * scale - got.value) <= 0.5 * 10 ** -got.digits + 1e-9 ? "same" : "another number";
}
/** `answers` and each place's `figures`: Map of "scope|measure" to a figure. */
export function compare(answers, places, isPercent) {
  const differences = [], tally = {}, decimals = new Map(), used = new Set();
  for (const p of places) {
    const t = (tally[p.name] = { compared: 0, different: 0, skipped: p.skipped ?? 0 });
    for (const [key, got] of p.figures) {
      const at = got.at ?? key, answer = got.answer !== undefined ? got.answer : answers.get(at)?.value, measure = key.split("|")[1];
      if (got.answer === undefined && !answers.has(at)) { t.skipped++; continue; }
      t.compared++; used.add(key);
      const word = judge(answer, got, isPercent(measure));
      if (word !== "same") { t.different++; differences.push({ figure: key, place: p.name, says: got.text ?? got.value ?? null, service: answer ?? null, what: word }); }
      if (got.digits !== undefined && isPercent(measure) && !none(got.value)) { if (!decimals.has(key)) decimals.set(key, new Map()); decimals.get(key).set(p.name, got); }
    }
  }
  // The same figure printed with one decimal here and none there reads as two figures: 85% and 85.2%.
  const rounding = [...decimals].filter(([, m]) => new Set([...m.values()].map((g) => g.digits)).size > 1).map(([figure, m]) => ({ figure, printed: Object.fromEntries([...m].map(([p, g]) => [p, g.text])) }));
  return { figures: used.size, tally, differences, rounding };
}
