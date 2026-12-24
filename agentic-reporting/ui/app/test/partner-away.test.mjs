// The file service is away: a partner version is not drawn from the maker's own figures, and nothing is sent.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
process.env.PAGE_FROM_TEMPLATE = "1"; process.env.EXPORT = "http://127.0.0.1:9"; // nobody answers there
const { NOT_NOW, laidOut, partnersOnly } = await import("../server/from-template.mjs?partner-away"), src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const me = (role, may) => ({ role, area: { code: "*" }, can: { "share.partner": may } }), spec = (audience) => ({ spec: { audience, campaign: "C", filters: [], sections: [{ id: "a", query: { kind: "value", measure: "m", filters: [] } }] } });
test("without the file service there is no laid-out page", async (t) => { t.mock.method(console, "error", () => {}); const r = spec("partner"); assert.equal(await laidOut({ ...r, scoped: { ...r, limits: [], covers: null } }, { who: {}, me: me("national", true) }), null); });
test("then whoever makes partner versions sees none; partners and internal reports go on as before", () => {
  assert.equal(partnersOnly(spec("partner"), me("national", true)), true); assert.equal(partnersOnly(spec("internal"), me("national", true)), false);
  assert.equal(partnersOnly(spec("partner"), me("partner", true)), false); assert.equal(partnersOnly(spec("partner"), me("district", false)), false); assert.equal(partnersOnly({}, me("national", true)), false);
  assert.equal(NOT_NOW[0], 503); assert.match(NOT_NOW[1], /The partner version can't be shown just now/);
});
test("the reading page asks this at every place it is laid out", () => { const t = src("server/read.mjs"); assert.equal(t.match(/await paperOf\(report, r\)/g).length, 2); assert.equal(t.match(/await laidOut\(/g).length, 1); assert.match(t, /if \(!x && FROM_TEMPLATE && partnersOnly\(report, r\.me\)\) throw new Say/); });
test("both editors show none and send none", () => {
  const old = src("src/Editor.tsx"), page = src("src/setup/setup.tsx"); assert.match(old, /reach && !noVersion/); assert.match(old, /\{noVersion \? <p className="page-hint" role="alert"><b>The partner version can't be shown just now\.<\/b>/);
  assert.equal(page.match(/disabled=\{!!busy \|\| d\.closed \|\| unseen \|\|/g).length, 2); assert.match(page, /unseen = noFile && spec\.audience === "partner"/); assert.match(src("src/setup/preview.tsx"), /onFail\(!!err\)/);
});
