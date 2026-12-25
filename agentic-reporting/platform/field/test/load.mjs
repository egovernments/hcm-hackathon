// Loads the calculation, on request with one place changed: load({ file, from, to }).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const FILES = ["world.js", "team.js", "plan.js", "round.js", "many.js"], at = (f) => new URL(`../public/js/${f}`, import.meta.url);
export async function load(change = null) {
  const urls = { "assumptions.js": at("assumptions.js").href }, all = {};
  for (const f of FILES) { // each file imports only from those before it
    let code = readFileSync(at(f), "utf8");
    if (change?.file === f) { assert.equal(code.split(change.from).length, 2, `the text of this fault must be in ${f} exactly once`); code = code.replace(change.from, () => change.to); }
    code = code.replace(/"\.\/([a-z]+\.js)"/g, (_, g) => { assert.ok(urls[g], `${f} imports ${g} too early`); return JSON.stringify(urls[g]); });
    urls[f] = change ? `data:text/javascript,${encodeURIComponent(code)}` : at(f).href; Object.assign(all, await import(urls[f]));
  }
  return all;
}
