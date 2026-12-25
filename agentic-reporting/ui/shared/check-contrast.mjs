// Checks tokens.css: text contrast, control contrast, and whether statuses and chart colours stay apart for
// colour-blind readers. Also writes tokens.json (plain hex values, for exports). Run: node check-contrast.mjs
import { readFileSync, writeFileSync } from "node:fs";
const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const themes = {};
for (const name of ["field", "ministry", "night", "digit"]) {
  const body = css.match(new RegExp(`\\[data-theme="${name}"\\] \\{([\\s\\S]*?)\\n\\}`))[1];
  themes[name] = Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}
const lin = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const lum = (h) => lin(h).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Machado 2009, full severity, on linear RGB
const CVD = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const oklab = (h, m) => {
  const v = lin(h), [r, g, b] = m.map((row) => Math.min(1, Math.max(0, row.reduce((s, k, i) => s + k * v[i], 0))));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), a = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * a - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * a + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * a - 0.808675766 * s];
};
const apart = (a, b, m) => 100 * Math.hypot(...oklab(a, m).map((x, i) => x - oklab(b, m)[i]));
const statuses = ["low", "moderate", "high", "no-target", "low-activity", "not-reported"];
let failed = 0;
for (const [name, t] of Object.entries(themes)) {
  const text = [], marks = [];
  for (const fg of ["text", "text-2", "text-muted", "link"]) for (const bg of ["bg", "surface", "surface-2", "surface-sunk"]) text.push([fg, bg]);
  for (const s of ["primary-text/primary", "primary-text/primary-hover", "selected-text/selected", "text/selected", "disabled-text/disabled-bg", "ok-text/ok-bg", "info-text/info-bg", "warn-text/warn-bg", "error-text/error-bg", "stale-text/stale-bg", "error-text/surface", "chart-axis/surface"]) text.push(s.split("/"));
  for (const s of statuses) { text.push([`status-${s}-text`, `status-${s}-bg`]); marks.push([`status-${s}-mark`, "surface"]); }
  for (const s of statuses.slice(0, 5)) marks.push([`status-${s}-mark`, `status-${s}-bg`]);
  for (const s of ["border-control", "focus", "selected-border", "primary-border", "chart-target", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "chart-other"]) marks.push([s, "surface"]);
  if (t.heading) for (const bg of ["bg", "surface", "surface-2", "selected"]) text.push(["heading", bg]);
  marks.push(["focus", "bg"], ["border-control", "bg"]);
  for (const [min, list, what] of [[4.5, text, "text"], [3, marks, "marks"]]) {
    const r = list.map(([a, b]) => { if (!t[a] || !t[b]) throw new Error(`${name}: missing ${a} or ${b}`); return [ratio(t[a], t[b]), a, b]; }).sort((x, y) => x[0] - y[0]);
    const bad = r.filter((x) => x[0] < min); failed += bad.length;
    console.log(`${name.padEnd(9)} ${what.padEnd(6)} ${list.length} pairs, need ${min}:1, lowest ${r[0][0].toFixed(2)} (${r[0][1]} on ${r[0][2]})${bad.length ? "  FAIL " + bad.map((x) => `${x[1]} on ${x[2]} ${x[0].toFixed(2)}`).join("; ") : "  ok"}`);
  }
  const groups = { "status marks": [["low", "moderate", "high"].map((s) => `status-${s}-mark`), "all", 8], "chart 1-6": [[1, 2, 3, 4, 5, 6].map((i) => `chart-${i}`), "adjacent", 8] };
  if (name === "digit") {
    // The brand orange means "press this". It must not look like Low, Moderate or High. Shape and word help too, so the floor is 6.
    const near = ["low", "moderate", "high"].flatMap((s) => Object.entries(CVD).map(([k, m]) => [apart(t.primary, t[`status-${s}-mark`], m), s, k])).sort((a, b) => a[0] - b[0])[0];
    if (near[0] < 6) failed++;
    console.log(`digit     brand orange against status marks: closest ${near[0].toFixed(1)} (${near[1]}, ${near[2]}), need 6${near[0] < 6 ? "  FAIL" : "  ok"}`);
  }
  for (const [g, [keys, mode, min]] of Object.entries(groups)) {
    let worst = [Infinity];
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (mode === "all" || j === i + 1)
      for (const [k, m] of Object.entries(CVD)) { const d = apart(t[keys[i]], t[keys[j]], m); if (d < worst[0]) worst = [d, keys[i], keys[j], k]; }
    if (worst[0] < min) failed++;
    console.log(`${name.padEnd(9)} ${g}: closest pair ${worst[0].toFixed(1)} (${worst.slice(1).join(", ")}), need ${min}${worst[0] < min ? "  FAIL" : "  ok"}`);
  }
}
writeFileSync(new URL("./tokens.json", import.meta.url), JSON.stringify(themes, null, 2) + "\n");
console.log(failed ? `${failed} FAILED` : "All checks passed. tokens.json written.");
process.exit(failed ? 1 : 0);
