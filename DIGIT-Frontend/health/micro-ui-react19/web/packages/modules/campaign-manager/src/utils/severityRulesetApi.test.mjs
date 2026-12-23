// Run from the campaign-manager folder: node --test src/utils/severityRulesetApi.test.mjs
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { I18N_KEYS } from "./i18nKeyConstants.js";
import { loadRuleset, saveRuleset } from "./severityRulesetApi.js";
import { SCHEMA_CODE } from "./severityRulesets.js";

const K = I18N_KEYS.SEVERITY_RULESETS;
const CAMPAIGN = { campaignNumber: "c9", projectType: "AZT", status: "created", startDate: Date.parse("2026-04-10"), endDate: Date.parse("2026-04-13") };
const record = (campaignNumber, data = {}, rest = {}) => ({
  id: `id-${campaignNumber}`,
  tenantId: "test",
  schemaCode: SCHEMA_CODE,
  isActive: true,
  data: { campaignType: "AZT", campaignNumber, timezone: "UTC", startDate: "2026-01-01", plannedDays: 4, version: 3, rules: [], ...data },
  ...rest,
});

// A made-up server: what it holds, and the writes it was asked for.
let campaigns, records, writes, reply;
beforeEach(() => {
  campaigns = [CAMPAIGN];
  records = [record("DEFAULT"), record("c9")];
  writes = [];
  reply = (body) => ({ mdms: [{ ...body.Mdms, id: body.Mdms.id || "new-id" }] });
  globalThis.window = {};
  globalThis.Digit = {
    CustomService: {
      getResponse: async ({ url, body }) => {
        if (url === "/project-factory/v1/project-type/search") return { CampaignDetails: campaigns };
        if (url === "/mdms-v2/v2/_search") return { mdms: records };
        writes.push({ url, body });
        return reply(body);
      },
    },
  };
});

test("a campaign with its own ruleset gets that one", async () => {
  assert.deepEqual(await loadRuleset("test", "c9"), { record: records[1] });
});

test("a campaign without one gets an unsaved copy of its type's default, and loading writes nothing", async () => {
  records = [record("DEFAULT"), record("c9", {}, { isActive: false }), record("DEFAULT", { campaignType: "SMC" })];
  const { record: copy } = await loadRuleset("test", "c9");
  assert.equal("id" in copy, false);
  assert.deepEqual([copy.data.code, copy.data.startDate, copy.data.plannedDays, copy.data.copiedFromVersion], ["AZT.c9", "2026-04-10", 4, 3]);
  assert.deepEqual(writes, []);
});

test("what is missing is named", async () => {
  campaigns = [{ ...CAMPAIGN, endDate: null }];
  records = [record("DEFAULT")];
  assert.deepEqual(await loadRuleset("test", "c9"), { problem: K.NO_DATES });
  records = [];
  assert.deepEqual(await loadRuleset("test", "c9"), { problem: K.NO_RULESET, campaignType: "AZT" });
  campaigns = [];
  assert.deepEqual(await loadRuleset("test", "c9"), { problem: K.NO_CAMPAIGN });
});

test("two active rulesets for one campaign are an error, not a guess", async () => {
  records = [record("c9"), record("c9")];
  await assert.rejects(loadRuleset("test", "c9"), /2 active rulesets for c9/);
});

test("the first save creates the ruleset as version 1", async () => {
  records = [record("DEFAULT")];
  const { record: copy } = await loadRuleset("test", "c9");
  const saved = await saveRuleset(copy, copy.data);
  assert.deepEqual(writes, [{ url: `/mdms-v2/v2/_create/${SCHEMA_CODE}`, body: { Mdms: copy } }]);
  assert.deepEqual([saved.id, saved.data.version], ["new-id", 1]);
});

test("a later save updates the same record with the next version", async () => {
  const saved = await saveRuleset(records[1], { ...records[1].data, rules: ["changed"] });
  assert.equal(writes[0].url, `/mdms-v2/v2/_update/${SCHEMA_CODE}`);
  assert.deepEqual([saved.id, saved.data.version, saved.data.rules], ["id-c9", 4, ["changed"]]);
});

test("nothing is written when someone else saved first", async () => {
  const [, loaded] = records;
  records = [record("c9", { version: 4 })];
  assert.equal(await saveRuleset(loaded, loaded.data), null);
  const { id, ...unsaved } = loaded;
  assert.equal(await saveRuleset(unsaved, unsaved.data), null);
  assert.deepEqual(writes, []);
});

test("a save the server does not confirm is an error", async () => {
  reply = () => ({ mdms: [] });
  await assert.rejects(saveRuleset(records[1], records[1].data), /did not return the saved ruleset/);
});

test("the server's own MDMS path is used when it is set", async () => {
  globalThis.window = { globalConfigs: { getConfig: (key) => (key === "MDMS_V2_CONTEXT_PATH" ? "other-mdms" : undefined) } };
  const urls = [];
  const { getResponse } = Digit.CustomService;
  Digit.CustomService.getResponse = (request) => {
    urls.push(request.url);
    return getResponse({ ...request, url: request.url.replace("other-mdms", "mdms-v2") });
  };
  await loadRuleset("test", "c9");
  assert.ok(urls.includes("/other-mdms/v2/_search"));
});
