// The app under a path of its own: what comes in loses the path, what goes out has it, and nothing outside it is answered.
import test from "node:test"; import assert from "node:assert/strict"; import http from "node:http"; import { readFileSync } from "node:fs";
import { atBase, inPage, under } from "../server/base.mjs";
import { nextIn } from "../server/door-under.mjs";
import { inHtml, under as inBrowser } from "../src/base.ts";

test("one rule on both sides", () => {
  for (const f of [under, inBrowser]) for (const [to, want] of [["/r/x?a=1", "/one/r/x?a=1"], ["/#/edit/d_1", "/one/#/edit/d_1"], ["/one/r/x", "/one/r/x"], ["/onestep", "/one/onestep"], ["/superset/dashboard/7/", "/superset/dashboard/7/"], ["//elsewhere.org/x", "//elsewhere.org/x"], ["https://a.org/r/x", "https://a.org/r/x"], ["#/reports", "#/reports"], ["data:x", "data:x"]]) assert.equal(f(to, "/one"), want, to);
  for (const f of [under, inBrowser]) assert.equal(f("/r/x", ""), "/r/x");
});
test("links in a drawing", () => assert.equal(inHtml('<svg><a href="/r/x?place=A/B"><path/></a><a href="#/home"></a><a href="/superset/x"></a></svg>', "/one"), '<svg><a href="/one/r/x?place=A/B"><path/></a><a href="#/home"></a><a href="/superset/x"></a></svg>'));
test("in and out", async () => {
  const s = http.createServer(atBase((q, r) => { r.writeHead(q.url === "/go" ? 302 : 200, q.url === "/go" ? { location: "/r/x" } : {}); r.end(q.url); }, "/one")); await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  const ask = async (p) => { const r = await fetch(`http://127.0.0.1:${s.address().port}${p}`, { redirect: "manual" }); return [r.status, r.headers.get("location") ?? await r.text()]; };
  try {
    assert.deepEqual(await ask("/one/share/reports?x=1"), [200, "/share/reports?x=1"]); assert.deepEqual(await ask("/one/go"), [302, "/one/r/x"]); assert.deepEqual(await ask("/one?a=b"), [302, "/one/?a=b"]); assert.deepEqual(await ask("/healthz"), [200, "/healthz"]);
    for (const p of ["/", "/share/reports", "/onestep", "/one//elsewhere.org"]) assert.equal((await ask(p))[0], 404, p);
  } finally { s.close(); }
});
test("a reading page asks, loads and saves nothing outside the path", () => {
  const script = (f) => readFileSync(new URL(`../src/read/${f}`, import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""), page = `<a href="/r/x">x</a><form action="/r/x/file"></form><div data-ask="/r/x?ask" data-script="/assets/ask.js"></div><i data-drill="/r/x"></i><a href="/superset/d/1/">s</a><a href="//else.org">e</a><script>${script("page.js")}${script("drill-page.js")}</script>`;
  const left = [...inPage(page, "/one").matchAll(/["'`]\/(?!\/|one\/|superset\/)[a-z][^"'`]{0,40}/g)].map((m) => m[0]); assert.deepEqual(left, []); assert.equal(inPage(page, ""), page);
  assert.match(inPage(page, "/one"), /data-drill="\/one\/r\/x"/); assert.match(inPage(page, "/one"), /a\.href = "\/one\/r\/files\/"/);
});
test("after the sign-in people are where they wanted to go, with what stands after #, and never outside the app", () => {
  for (const to of ["/one/#/reports?draft=abc", "/one/#/setup/r_1?campaign=SMC%202026", "/one/r/smc-2026?place=A/B", "/one/?template=t_x&campaign=y#/reports"]) assert.equal(nextIn(to, "/one/"), to);
  for (const to of [null, "/", "/#/reports", "/superset/", "/one/../superset/", "//elsewhere.org/one/#/x", "https://elsewhere.org/one/", "http://", "/onestep/#/x"]) assert.equal(nextIn(to, "/one/"), "/one/", String(to));
});
