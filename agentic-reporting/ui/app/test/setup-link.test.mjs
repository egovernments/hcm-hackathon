// "Open in Report setup" stands only where it leads somewhere: a saved report of one's own, made from a template, and an address to go to.
import assert from "node:assert/strict"; import test from "node:test"; import { buildSync } from "esbuild";
const { outputFiles: [o] } = buildSync({ entryPoints: [new URL("../src/setupLink.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm" }), { setupUrl } = await import("data:text/javascript;base64," + Buffer.from(o.text).toString("base64"));
const S = "https://setup.example.org", own = { id: "r_1", where: "service", template: false, right: "own", fromTemplate: "t_1" };
test("one's own report from a template leads to its number there", () => { assert.equal(setupUrl(S, own), `${S}/#/reports/r_1`); assert.equal(setupUrl(S + "/", own), `${S}/#/reports/r_1`); });
test("everything else has no link", () => { for (const x of [null, { ...own, right: "edit" }, { ...own, right: "view" }, { ...own, right: undefined }, { ...own, fromTemplate: undefined }, { ...own, template: true }, { ...own, where: "browser" }]) assert.equal(setupUrl(S, x), ""); assert.equal(setupUrl("", own), ""); });
