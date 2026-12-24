// What partners may read about a saved measure. No server and no lenspack needed: node --test test/partner-text.test.mjs
import assert from "node:assert/strict"; import test from "node:test"; import { readFileSync } from "node:fs";
import { partnerText } from "../partner-text.mjs";
const closed = ["Treated where there is no target", "Refused", "Visit records (facility)"], cut = (t) => partnerText("target_achievement", t, closed);
test("the two sentences that aren't about the figure itself are left out", () => assert.equal(cut("Treated / target. Facilities without a target are left out of both; see Treated where there is no target. Empty means no visit records or no target, not 0%."), "Treated / target. Facilities without a target are left out of both."));
test("a text without them stays as it is, and none stays none", () => { assert.equal(cut("Every record, duplicates included."), "Every record, duplicates included."); assert.equal(cut(undefined), null); });
test("a new wording that slips past the cuts stops the generator", () => {
  assert.throws(() => cut("Treated / target. It is empty where no records came in."), /says more than what the figure is/);
  assert.throws(() => cut("Treated / target. Treated where there is no target is counted apart."), /names "Treated where there is no target"/);
  assert.throws(() => cut("Treated / target, without Visit records (facility)"), /names "Visit records \(facility\)"/);
});
test("the saved file holds only such texts for partners", () => {
  const sets = Object.entries(JSON.parse(readFileSync(new URL("../metrics.json", import.meta.url), "utf8")).datasets), partner = sets.filter(([n]) => /_partner__/.test(n)).flatMap(([, x]) => x.metrics), theirs = new Set(partner.map((m) => m.label)), others = [...new Set(sets.flatMap(([, x]) => x.metrics.map((m) => m.label)))].filter((l) => !theirs.has(l));
  assert.ok(partner.length && others.includes("Treated where there is no target")); for (const m of partner) assert.equal(partnerText(m.name, m.description ?? undefined, others), m.description);
});
