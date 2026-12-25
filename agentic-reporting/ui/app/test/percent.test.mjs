// A percentage is written one way everywhere: percent() in app/catalogue/figures.mjs. Until December the Data page rounded for itself: 90% for 89.6%, and 70% for 69.96%.
import assert from "node:assert/strict"; import { mkdtempSync, readdirSync, readFileSync } from "node:fs"; import path from "node:path"; import { test } from "node:test"; import { pathToFileURL } from "node:url"; import { build } from "esbuild"; import { tmpdir } from "node:os";
const app = path.join(import.meta.dirname, "..");
globalThis.localStorage ??= { getItem: () => null, setItem() {} }; globalThis.location ??= { hash: "", search: "", origin: "http://x", pathname: "/" }; globalThis.setInterval = () => 0; delete globalThis.BroadcastChannel; // or its minutely look at the sign-in keeps this test open
const load = async (f) => { const out = path.join(mkdtempSync(path.join(tmpdir(), "percent-")), "m.mjs"); await build({ entryPoints: [path.join(app, f)], outfile: out, absWorkingDir: app, bundle: true, format: "esm", platform: "node", logLevel: "silent", alias: { react: "preact/compat" } }); return import(pathToFileURL(out)); };

test("a share column and the Data page write a share like every report", async () => {
  const lib = (await load("src/lib.ts")).fmt, atlas = (await load("src/atlas/util.ts")).fmt;
  for (const [v, said] of [[0.9, "90.0%"], [0.6996, "69.9%"], [0.8961, "89.6%"], [0, "0.0%"], [1.187, "118.7%"]]) { assert.equal(lib(v, undefined, "share"), said); assert.equal(atlas(v, "percent"), said); }
  assert.equal(lib(null, undefined, "share"), "–"); assert.equal(lib("", undefined, "share"), "–"); assert.equal(atlas(null, "percent"), "No value"); assert.equal(atlas(NaN, "percent"), "No value");
});
test("a change keeps its sign, and nothing has none", async () => {
  const lib = (await load("src/lib.ts")).fmt;
  for (const [v, said] of [[0.1, "+10.0%"], [-0.1, "-10.0%"], [-0.6996, "-70.0%"], [0, "0.0%"], [0.0001, "0.0%"], [-0.0001, "0.0%"]]) assert.equal(lib(v, undefined, "change"), said);
});

/* Every percentage made by hand in the app. How wide a bar is, or where something stands, is no figure: whatever is inside a style is left out. What remains is in this list, with its reason. */
const FINE = [
  ["src/Blocks.tsx", "const axis =", "the marks along a chart, whole steps"], ["src/Blocks.tsx", "function nice(", "where those marks go"],
  ["src/Editor.tsx", "Math.round(scale * 100)", "how far the page is zoomed"], ["src/Inspector.tsx", "pack.highLine * 100", "a limit, set as a whole number"], ["src/Inspector.tsx", "Low is under 70%, Moderate from 70%", "the same limit, in its sentence"],
  ["src/Send.tsx", "value * 100", "a limit the person types"], ["src/guide/charts.tsx", "limits.high * 100", "a limit, set as a whole number"], ["src/guide/home.tsx", "answer.pct, { n: String(Math.round(v * 100)) }), means", "the limits in the map's legend"],
  ["src/guide/home.tsx", "shareText.replace", "written by the shared rule, with French spacing"], ["src/guide/ask.ts", "d / r.ref", "how much more or less than another count, in words"],
  ["src/atlas/MapView.tsx", "Math.min(34 / L, .3) * 100", "where a line on the map ends"],
  ["src/superset/plain.ts", "Math.round(v! * 100) === +n[i]", "finds a legend Superset wrote"],
  ["src/read/facts.mjs", "x * 100 - said", "finds the exact share behind the finding's whole percent, then writes it by the shared rule"],
  ["src/read/facts.mjs", "const base = s && ", "passes on a finding's own figure"], ["src/guide/checks.mjs", "m[", "passes on a finding's own figure"],
  ["../shared/claims/claims.ts", "const reads =", "compares a typed share with a figure, at the decimals the person typed"], ["../shared/claims/claims.ts", "typed = (share", "offers a share at the decimals the person typed"],
  ["../shared/claims/claims.ts", "(a.value / b.value) * 100", "compares a typed share of two counts"], ["../shared/claims/claims.ts", "Math.abs(a - b) * 100", "a gap in points, not a share"], ["../shared/claims/claims.ts", "Math.abs(1 - f.value) * 100", "a gap in points, not a share"],
  ["../shared/claims/claims.ts", "n.percent ? f.value * 100", "how near a typed number is to a figure, never shown"], ["../shared/claims/claims.ts", "facts.lines[", "a limit, set as a whole number"],
  ["src/guide/strings.ts", 'pct: "{n}%"', "the sign, for a figure share() has written"],
];
const MADE = /\* ?100\b(?!\d)|\/ ?0\.01\b|\}%|["'`]\s?%["'`]|style: ?["']percent["']|["'`][,+]?\.\d%["'`]/g; // the last: a format that leaves the rounding to a chart program
/** Takes out what is inside a style, however deep its brackets go. */
function unstyled(t) {
  for (const [start, open, close] of [[/style=\{/g, "{", "}"], [/style="/g, null, '"'], [/style="?--[\w-]+:/g, null, '"']]) for (let m; (start.lastIndex = 0, m = start.exec(t));) {
    let i = m.index + m[0].length, deep = 1; for (; i < t.length && deep; i++) { if (open) deep += t[i] === open ? 1 : t[i] === close ? -1 : 0; else if (t[i] === "$" && t[i + 1] === "{") { let d = 1; i += 2; for (; i < t.length && d; i++) d += t[i] === "{" ? 1 : t[i] === "}" ? -1 : 0; i--; } else if (t[i] === close) deep = 0; }
    t = t.slice(0, m.index) + t.slice(i);
  }
  return t;
}
const files = (d) => readdirSync(path.join(app, d), { recursive: true }).filter((f) => /\.(tsx?|m?js)$/.test(f) && !/(^|\/)test[\w-]*(\/|\.)|\.test\.|(^|\/)released\//.test(f)).map((f) => path.join(d, f));
const made = (f, text) => unstyled(text.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "")).split("\n").flatMap((l) => [...l.matchAll(MADE)].map((m) => ({ f, near: l.slice(Math.max(0, m.index - 110), m.index + 110).trim() })));
test("where a figure comes from is written like the figure itself, also just under a limit", async () => {
  const { num: written } = await import("../server/setup/explain.mjs"); assert.equal(written(0.94962, "percent"), "94.9%"); assert.equal(written(0.8961, "percent"), "89.6%"); assert.equal(written(null, "percent"), null); assert.equal(written(1234.56), "1,234.6");
});
test("typed words: the report's own spelling is right, and so is a plain rounding", async () => {
  const { check } = await import("../../shared/claims/claims.ts"), about = (value) => ({ figures: [{ part: "a", partTitle: "Target achievement", measure: "cov", label: "Target achievement", value, percent: true, shown: "", place: "", ofTarget: true, headline: true }], trends: [], spreads: [], lines: [.7, .95] });
  const wrong = (t, v) => check(t, about(v)).issues.filter((i) => i.kind === "number").length;
  for (const [t, v] of [["85%", .852], ["85.2%", .852], ["69.9%", .6996], ["70%", .6996], ["90.0%", .9], ["90%", .9]]) assert.equal(wrong(`Target achievement was ${t}.`, v), 0, t);
  for (const [t, v] of [["86%", .852], ["85.3%", .852], ["69.8%", .6996]]) assert.equal(wrong(`Target achievement was ${t}.`, v), 1, t);
});
test("nobody else in the app rounds a percentage", () => {
  const all = [...files("src"), ...files("server"), ...files("../shared/claims")].flatMap((f) => made(f, readFileSync(path.join(app, f), "utf8"))), known = FINE, of = (x) => known.find(([f, part]) => f === x.f && x.near.includes(part));
  assert.deepEqual(all.filter((x) => !of(x)).map((x) => `${x.f}: ${x.near}`), [], "a percentage made by hand: use percent() from app/catalogue/figures.mjs");
  assert.deepEqual(known.filter(([f, part]) => !all.some((x) => x.f === f && x.near.includes(part))).map(([f, part]) => `${f}: ${part}`), [], "no longer there: take it off the list");
});
/* oxlint-disable no-template-curly-in-string -- pieces of code to search, not text to fill in */
test("the search finds what it is for, and leaves bars alone", () => {
  const n = (t) => made("x", t).length;
  for (const t of ['axis: { format: ".1%" }', "const p = `${Math.round(v * 100)}%`;", "return (v * 100).toFixed(1) + '%';", 'new Intl.NumberFormat("en", { style: "percent" })', "const p = v * 100;"]) assert.ok(n(t), t);
  for (const t of ["<i style={{ width: `${v / max * 100}%` }} />", '`<i style="height:${Math.max(1, x * 100).toFixed(0)}%"></i>`', "<b>{percent(v)}</b>", "// 90% * 100"]) assert.equal(n(t), 0, t);
});
