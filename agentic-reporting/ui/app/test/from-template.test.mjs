// The reading page from the shared template: what the file service laid out, the way down for our own people, and nothing beyond their file for partners.
import assert from "node:assert/strict"; import test from "node:test"; import http from "node:http"; import { readFileSync } from "node:fs";
import { paperPage } from "../src/read/paper.mjs"; import { reportPage } from "../src/read/html.mjs"; import { makeFacts } from "../src/read/facts.mjs";
const paper = JSON.parse(readFileSync(new URL("blocks.json", import.meta.url), "utf8"));
const kid = (name, treated) => ({ name, level: "lga", path: "S/" + name, target: 100, treated, records: treated }), l = [kid("A", 41), kid("B", 93)], root = { name: "S", level: "state", path: "S", target: 200, treated: 134, records: 134 };
const F = { partner: true, kids: (p) => (p === root ? l : []), counted: (p) => ({ share: p.treated / p.target }) }, report = { edit: "/?report=r_1", files: ["pdf"], maySend: true };
test("a partner reads the file's figures and opens places by name, without one figure more", () => {
  const h = paperPage({ paper: { ...paper, partner: true }, report, F, p: root, base: "/r/r_1", here: "/r/r_1", sent: { kind: "changed", at: "2026-12-01T00:00:00Z", now: "61.7%", then: "58.2%" } });
  assert.match(h, /<a href="\/r\/r_1\?place=S\/A">A<\/a>/); for (const x of ["61.7", "58.2", "41.0%", "93.0%"]) assert.ok(!h.includes(x), x); assert.match(h, /The data changed after this was sent to you/);
});
test("everything to do with a report stays: send, change, download, and the place where a closer look opens", () => {
  const h = paperPage({ paper, report, base: "/r/r_1", here: "/r/r_1" }); for (const x of ["do=send", ">Edit this report<", 'value="pdf"', "data-closer", "Send"]) assert.ok(h.includes(x), x); assert.ok(h.includes(paper.title));
});
test("the file service is asked for the report the PDF is made from, as the reader; when it doesn't answer, the old page stays", async () => {
  let got, status = 200; const s = http.createServer(async (q, a) => { let b = ""; for await (const c of q) b += c; got = { body: JSON.parse(b), who: q.headers["x-demo-person"], url: q.url }; a.writeHead(status); a.end(JSON.stringify(paper)); }); await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  Object.assign(process.env, { PAGE_FROM_TEMPLATE: "1", EXPORT: `http://127.0.0.1:${s.address().port}` }); const { laidOut } = await import("../server/from-template.mjs?on");
  const part = { id: "a", title: "T", query: { kind: "value", measure: "m", filters: [{ dimension: "campaign", op: "eq", value: "SMC 2026" }, { dimension: "state", op: "eq", value: "S" }] } }, spec = { title: "R", subtitle: "", audience: "internal", campaign: "SMC 2026", filters: [], sections: [part] };
  const r = { who: { "x-demo-person": "state" }, me: { role: "state", area: { code: "S" } } }, rep = { spec, scoped: { spec, covers: null } }, out = await laidOut(rep, r);
  assert.equal(out.title, paper.title); assert.equal(got.url, "/page"); assert.equal(got.who, "state"); assert.equal(got.body.role, "state"); assert.equal(got.body.spec.subtitle, "Area: S");
  assert.deepEqual(got.body.spec.filters.map((f) => f.value), ["SMC 2026", "S"]);
  // Whether somebody makes a partner's file is the access policy's answer, never a list of roles here.
  const theirs = { ...spec, audience: "partner" }, forThem = { spec: theirs, scoped: { spec: theirs, covers: null } };
  for (const [may, want] of [[true, "partner"], [false, "internal"], [undefined, "internal"]]) { await laidOut(forThem, { ...r, me: { ...r.me, can: { "share.partner": may } } }); assert.equal(got.body.spec.audience, want); }
  status = 503; assert.equal(await laidOut(rep, r), null); assert.equal(await laidOut({ ...rep, spec: { ...spec, said: "x" } }, r), null); s.close();
});
test("our own people keep the old page's headline, area map and lower half, drawn by the same functions; a partner gets none of it", () => {
  const place = (path, target, treated) => ({ path, name: path.split("/").at(-1), parent: path.includes("/") ? path.split("/").slice(0, -1).join("/") : "", level: ["state", "lga", "ward", "facility"][path.split("/").length - 1], target, treated, visits: treated, records: treated, cycles: {}, reasons: {} });
  const names = ["A", "B", "C"], data = (at) => ({ campaign: "X", type: "SMC", from: "2026-07-02", upTo: "2026-08-31", issues: [], places: [place("S", 300, 210), ...names.flatMap((k, i) => [place("S/" + k, 100, 50 + 20 * i), ...names.map((w, j) => place(`S/${k}/${w}`, 30, 15 + 5 * j))])], spots: at });
  const spots = names.flatMap((k, i) => names.map((w, j) => ({ path: `S/${k}/${w}`, lat: 9 + i + j / 9, lon: 7 + (i % 2) + j / 7 }))), source = { at: Date.now() }, base = "/r/r_1", rep = { ...report, title: "T", campaign: { name: "X" }, at: [] };
  for (const [who, at] of [["state", "S"], ["district", "S/B"]]) {
    const F = makeFacts(data(spots)), p = F.get(at), old = reportPage({ F, p, base, here: base, report: rep, lead: "L", parts: ["<section>part</section>"], notes: [], source }), h = paperPage({ paper, report: rep, F, p, base, here: base, source });
    const area = (x) => /<figure class="rd-area">[\s\S]*?<\/figure>/.exec(x)?.[0], low = (x) => x.slice(x.lastIndexOf('<section id="places"'));
    assert.ok(area(h), who); assert.equal(area(h), area(old), who); assert.ok(area(h).includes(`${base}?place=S/${who === "state" ? "A" : "B/A"}`), "a click on an area opens that place"); assert.equal(low(h), low(old), who);
    assert.ok(old.includes(F.answer(p)) && h.includes(F.answer(p)), who);
  }
  const F = makeFacts(data(spots), { partner: true }), p = F.get("S"), h = paperPage({ paper: { ...paper, partner: true }, report: rep, F, p, base, here: base, source }); for (const x of ["rd-area", "rd-picture", "rd-hero", "rd-lead\">" + F.answer(p), "rd-bars", "?order="]) assert.ok(!h.includes(x), x); assert.match(h, /<section id="places"><h2>Open one place/); const around = h.replace(/<div class="rb-paper">[\s\S]*?(?=<section id="places")/, ""); assert.ok(around.length < h.length && !/\d%/.test(around), "no share outside the file's own parts");
  // One of our own people reading a partner version sees what the partner's file has.
  assert.ok(!paperPage({ paper: { ...paper, partner: true }, report: rep, F: makeFacts(data(spots)), p, base, here: base, source }).includes("rd-hero"));
});
