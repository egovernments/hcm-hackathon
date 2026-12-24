// The mock's rule calls, as the contract has them: drafts, switching on,
// stale drafts, and who may change a rule and when. All records here are made up.
import { beforeEach, expect, test } from "vitest";
import { as, call } from "./mockCall.js";

const current = async (id) => (await call("/rule/v1/_search", { Rule: { id: [id] } })).Rules[0];
const draftOf = (rule, fields) => {
  // eslint-disable-next-line no-unused-vars
  const { version, status, tenantId, proposedBy, decidedBy, decidedAt, createdAt, decidedByLabel, decisionComments, ...body } = rule;
  return { ...body, basedOnVersion: rule.version, ...fields };
};

// Round 1 is over, so its rules can change.
beforeEach(() => as("cm-samuel@CMP-SEED-6"));

test("with no criteria the search gives the version of each rule that runs or is paused", async () => {
  const { id, version } = await current("R-COUNT-01");
  await call("/rule/v1/_update", { Rule: { id, version }, workflow: { action: "PAUSE", comments: "No store counts this week." } });
  const { Rules, TotalCount } = await call("/rule/v1/_search", { Rule: {} });
  expect(TotalCount).toBe(Rules.length);
  expect(new Set(Rules.map((r) => r.status))).toEqual(new Set(["ACTIVE", "PAUSED"]));
  expect(Rules.find((r) => r.id === id)).toMatchObject({ status: "PAUSED", version });
});

test("a change is a draft until switched on; then the old version is replaced", async () => {
  const runs = await current("R-RATE-01");
  const rule = draftOf(runs, { when: [{ ...runs.when[0], limit: runs.when[0].limit + 3 }], reason: "Market days are busier." });
  const { Preview } = await call("/rule/v1/_preview", { Rule: rule });
  expect(Object.keys(Preview).sort()).toEqual(
    ["confirmedThatWouldBeLost", "dismissedThatWouldGo", "flagsNow", "flagsWithThisRule", "newlyFlagged", "noLongerFlagged"],
  );
  expect(Preview.flagsWithThisRule).toBeLessThanOrEqual(Preview.flagsNow);

  const { Rule: draft } = await call("/rule/v1/_create", { Rule: rule });
  expect(draft).toMatchObject({ id: "R-RATE-01", status: "DRAFT", proposedBy: "PERSON", basedOnVersion: runs.version });
  expect((await current("R-RATE-01")).version).toBe(runs.version);

  await expect(call("/rule/v1/_update", { Rule: { id: draft.id, version: draft.version }, workflow: { action: "ACTIVATE" } }))
    .rejects.toMatchObject({ code: "MISSING_FIELD", fields: ["workflow.comments"] });
  const { Rule: on } = await call("/rule/v1/_update", { Rule: { id: draft.id, version: draft.version }, workflow: { action: "ACTIVATE", comments: "Agreed." } });
  expect(on).toMatchObject({ status: "ACTIVE", decidedBy: "cm-samuel" });
  const history = (await call("/rule/v1/_search", { Rule: { id: ["R-RATE-01"], includeHistory: true } })).Rules;
  expect(history.find((v) => v.version === runs.version).status).toBe("REPLACED");
});

test("a draft based on an older version cannot be saved", async () => {
  const runs = await current("R-SYNC-01");
  const rule = draftOf(runs, { basedOnVersion: runs.version - 1, reason: "Older view." });
  await expect(call("/rule/v1/_create", { Rule: rule })).rejects.toMatchObject({ code: "MISMATCHED_ROW_VERSION" });
});

test("a limit outside the signal's range names the field", async () => {
  const runs = await current("R-LOAD-03");
  const rule = draftOf(runs, { when: [{ ...runs.when[0], limit: 9999 }], reason: "Too far." });
  await expect(call("/rule/v1/_create", { Rule: rule })).rejects.toMatchObject({ code: "INVALID_ENTITY", fields: ["Rule.when[0].limit"] });
});

test("only a campaign manager changes a rule", async () => {
  as("dist-meera");
  const runs = await current("R-HOURS-01");
  await expect(call("/rule/v1/_create", { Rule: draftOf(runs, { reason: "x" }) })).rejects.toMatchObject({ status: 403, code: "NOT_AUTHORIZED" });
  await expect(call("/rule/v1/_update", { Rule: { id: runs.id, version: runs.version }, workflow: { action: "PAUSE", comments: "x" } }))
    .rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
});

test("while the campaign runs a manager changes no rule either", async () => {
  as("cm-samuel");
  const { startDate, endDate, day } = (await call("/supervisor/v1/_search")).Supervisor.campaign;
  expect([startDate, endDate].map((ms) => new Date(ms).toISOString())).toEqual(["2026-06-09T18:30:00.000Z", "2026-06-14T18:29:59.000Z"]);
  expect(day).toBe("2026-06-12");
  const runs = await current("R-HOURS-01");
  await expect(call("/rule/v1/_create", { Rule: draftOf(runs, { reason: "x" }) })).rejects.toMatchObject({ status: 400, code: "CAMPAIGN_RUNNING" });
  await expect(call("/rule/v1/_update", { Rule: { id: runs.id, version: runs.version }, workflow: { action: "PAUSE", comments: "x" } }))
    .rejects.toMatchObject({ code: "CAMPAIGN_RUNNING" });
  expect(await current("R-HOURS-01")).toMatchObject({ status: "ACTIVE", version: runs.version });
});

test("the signal catalog gives each rule's ranges", async () => {
  const { Signals } = await call("/signal/v1/_search");
  const deliveries = Signals.find((s) => s.code === "worker_deliveries");
  expect(deliveries.metrics.find((m) => m.name === "deliveries_in_window")).toMatchObject({ unit: "deliveries", ops: ["GT", "GTE"] });
});
