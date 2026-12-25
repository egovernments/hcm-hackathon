// Names of places and campaigns outside a person's own area don't leave the server; a typed one is still answered with "outside your area". Made-up places.
import assert from "node:assert/strict"; import { test } from "node:test"; import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
import { plainly } from "../src/guide/find.ts";
const dir = mkdtempSync(path.join(tmpdir(), "names-")); process.env.IDENTITY_CLIENT = path.join(dir, "app.json"); process.env.OPENED = path.join(dir, "opened"); // made up: nobody signs in here
writeFileSync(process.env.IDENTITY_CLIENT, JSON.stringify({ client: "app", issuers: [{ tenant: "TEST", issuer: "http://127.0.0.1:9/realms/test" }] })); const { forPerson, namesElsewhere } = await import("../server/lens.mjs");
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), at = (state, lga, ward) => ({ in: { ...(state && { state }), ...(lga && { lga }), ...(ward && { ward }) }, camps: [state === "Northia" ? "North 2026" : "South 2026"] });
const whole = { measures: [{ key: "t", availability: "now", ex: { "North 2026": { v: 5 }, "South 2026": { v: 6 } } }], flags: [], issues: [], periods: [{ campaign: "North 2026" }, { campaign: "South 2026" }],
  dims: [["state", 1], ["lga", 2], ["ward", 3]].map(([key, level]) => ({ key, level, role: "place" })).concat({ key: "campaign", role: "campaign", values: ["North 2026", "South 2026"] }),
  places: { state: { Northia: { in: {}, camps: ["North 2026"] }, Southia: { in: {}, camps: ["South 2026"] } }, lga: { Alder: at("Northia"), Birchwell: at("Northia"), Cedarby: at("Southia") }, ward: { "Alder East": at("Northia", "Alder"), "Alder West": at("Northia", "Alder"), "Birch Hill": at("Northia", "Birchwell"), "Cedar End": at("Southia", "Cedarby") } } };
const seen = (role, area) => { const { elsewhere, ...m } = forPerson(whole, { role, area }, null, null); return { elsewhere, sent: JSON.stringify(m), limited: m.limited }; }, ALL = ["Northia", "Southia", "Alder", "Birchwell", "Cedarby", "Alder East", "Alder West", "Birch Hill", "Cedar End", "North 2026", "South 2026"];
const cases = { state: ["state", ["Northia"], ["Northia", "Alder", "Birchwell", "Alder East", "Alder West", "Birch Hill", "North 2026"]], district: ["district", ["Northia", "Alder"], ["Northia", "Alder", "Alder East", "Alder West", "North 2026"]], supervisor: ["supervisor", ["Northia", "Alder", "Alder East"], ["Northia", "Alder", "Alder East", "North 2026"]] };
for (const [name, [role, area, own]] of Object.entries(cases)) test(`${name}: only names of the own area and what lies above it are sent`, () => {
  const m = seen(role, area); assert.equal(m.limited, true); for (const n of ALL) assert.equal(m.sent.includes(`"${n}"`), own.includes(n), n);
});
test("somebody who sees everything gets everything, and nothing is compared", () => { const m = forPerson(whole, { role: "national", area: null }, null, null); assert.equal(m.limited, undefined); assert.equal(m.elsewhere, undefined); for (const n of ALL) assert.ok(JSON.stringify(m).includes(n)); });
test("a typed question about a place elsewhere is recognised on the server, with accents, case and signs left out", () => {
  const l = seen("supervisor", ["Northia", "Alder", "Alder East"]).elsewhere, ask = (q) => namesElsewhere(l, q, plainly);
  assert.equal(ask("How did cedarby do?"), "Cedarby"); assert.equal(ask("BIRCH-HILL, last week"), "Birch Hill"); assert.equal(ask("How many children in Alder East?"), ""); assert.equal(ask("cedarbyish"), ""); assert.equal(ask(undefined), ""); assert.equal(namesElsewhere(undefined, "Cedarby", plainly), "");
});
test("the server keeps the names out of both descriptions, and an unanswered check never becomes an answer about the own area", () => {
  assert.match(src("server/server.mjs"), /const \{ elsewhere, \.\.\.m \} = forPerson\(/); assert.ok(!/m\.elsewhere/.test(src("src/guide/match.ts")));
  assert.match(src("src/guide/match.ts"), /if \(far \|\| far === null\)/); assert.match(src("src/guide/store.ts"), /\? j\.name : null; \} catch \{ return null; \}/);
});
