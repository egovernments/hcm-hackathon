// The mock's groups, as the engine forms and decides them. All records here are made up.
import { beforeEach, expect, test, vi } from "vitest";

let as, call, flag;
// Each test starts the demo day again, so one decision does not change the next test.
beforeEach(async () => {
  vi.resetModules();
  ({ as, call, flag } = await import("./mockCall.js"));
  as("sup-aisha");
});

const list = (criteria = {}) => call("/case/v1/_search", { Case: criteria }, { limit: 200, offset: 0 });
const group = async (id) => (await list({ id: [id] })).Cases[0];
const find = async (test) => group((await list()).Cases.find(test).id);
const decide = (g, workflow, fields = {}) =>
  call("/case/v1/_update", { Case: { id: g.id, tenantId: g.tenantId, flags: g.flags.map(({ id, rowVersion }) => ({ id, rowVersion })), ...fields }, workflow });
const sync = (c) => c.kind === "AREA" && c.ruleIds[0] === "R-SYNC-01";
const spot = (c) => c.kind === "AREA" && c.ruleIds[0] === "R-SPOT-01";

test("every open flag is in exactly one line, and all three headings are in use", async () => {
  for (const user of ["sup-aisha", "sup-ravi", "dist-meera", "cm-samuel"]) {
    as(user);
    const { Cases, Lanes, TotalCount } = await list();
    const { Summary } = await call("/flag/summary/v1/_search");
    expect(Cases.reduce((n, c) => n + c.openFlags, 0)).toBe(Summary.open);
    expect(Lanes.reduce((n, l) => n + l.flags, 0)).toBe(Summary.open);
    expect(TotalCount).toBe(Cases.length);
  }
  expect((await list()).Lanes.every((l) => l.cases > 0)).toBe(true);
  expect((await list()).TotalCount).toBeGreaterThan(20); // more than one page
});

test("a supervisor gets only their own areas, and an area narrows the list", async () => {
  expect((await list()).Cases.every((c) => c.areaPath.startsWith("d1/b1/"))).toBe(true);
  expect((await list({ areaPath: "d1/b1/a2/" })).Cases.every((c) => c.areaPath === "d1/b1/a2/")).toBe(true);
  const own = (await list()).Cases.find(sync).id;
  as("sup-ravi");
  expect(await group(own)).toBeUndefined();
});

test("a group has one rule and area for many workers, or one worker with several flags", async () => {
  const area = await find(sync);
  expect(area).toMatchObject({ workers: 24, openFlags: 24, measuredMin: 25, measuredMax: 47.5, threshold: 24, workerRef: null, sampleFrom: 20 });
  expect(area.sample).toHaveLength(5);
  const worker = await find((c) => c.kind === "WORKER");
  expect(new Set(worker.flags.map((f) => f.workerRef)).size).toBe(1);
  expect(worker).toMatchObject({ lane: "DO_NOW", day: null });
  expect(worker).not.toHaveProperty("measuredMax");
});

test("starting the review moves each flag, with its own history", async () => {
  const g = await find(spot);
  expect(g.lane).toBe("QUICK_CHECK");
  const result = await decide(g, { action: "START_REVIEW" });
  expect(result).toMatchObject({ Skipped: [], TakenOut: [], Case: { status: "IN_REVIEW", openFlags: g.openFlags } });
  expect(result.Decided).toHaveLength(g.flags.length);
  expect((await flag(g.flags[0].id)).trail.at(-1)).toMatchObject({ action: "START_REVIEW", actor: "sup-aisha" });
});

test("dismissing many flags needs a look at the sample; a refused step changes nothing", async () => {
  const g = await find(sync);
  const step = { action: "DISMISS", reasonCode: "OTHER", comments: undefined }; // the note is optional, as in the engine
  await expect(decide(g, step)).rejects.toMatchObject({ code: "MISSING_FIELD", fields: ["Case.sampleChecked"] });
  await expect(decide(g, { ...step, reasonCode: undefined }, { sampleChecked: true })).rejects.toMatchObject({ fields: ["workflow.reasonCode"] });
  expect((await group(g.id)).openFlags).toBe(24);
  expect((await decide(g, step, { sampleChecked: true })).Case).toMatchObject({ status: "FINISHED", openFlags: 0 });
  expect((await list()).Cases.some((c) => c.id === g.id)).toBe(false);
});

test("a flag that was taken out stays open on its own; one that changed is left out and named", async () => {
  const g = await find(spot);
  const [out, changed, ...rest] = g.flags;
  await call("/flag/v1/_update", { Flag: { id: changed.id, tenantId: g.tenantId, rowVersion: changed.rowVersion }, workflow: { action: "START_REVIEW" } });
  const result = await decide(g, { action: "START_REVIEW" }, { takeOut: [out.id] });
  expect(result.TakenOut).toEqual([out.id]);
  expect(result.Skipped).toEqual([{ id: changed.id, reason: "CHANGED" }]);
  expect(result.Decided.sort()).toEqual(rest.map((f) => f.id).sort());
  expect((await list()).Cases.find((c) => c.flagId === out.id)).toMatchObject({ kind: "SINGLE", status: "NEW" });
});

test("a step that one flag refuses is undone for the others", async () => {
  const g = await find(spot);
  await decide(g, { action: "START_REVIEW" });
  const now = await group(g.id);
  const [noted] = now.flags;
  await call("/flag/v1/_update", { Flag: { id: noted.id, tenantId: g.tenantId, rowVersion: noted.rowVersion, context: { finding: "Given at the school." } } });
  await expect(decide(await group(g.id), { action: "CONFIRM" })).rejects.toMatchObject({ code: "MISSING_FIELD", fields: ["context.finding"] });
  expect((await group(g.id)).flags.every((f) => f.status === "IN_REVIEW")).toBe(true);
});

test("a reported flag stays as it is, and those above the field decide on none", async () => {
  as("cm-samuel");
  const id = (await find((c) => c.kind === "WORKER" && c.escalated)).id;
  expect(await group(id)).toMatchObject({ canAct: false, allowedActions: [] });
  for (const user of ["sup-aisha", "sup-ravi"]) {
    as(user);
    const g = await group(id);
    if (!g) continue;
    const result = await decide(g, { action: "START_REVIEW" });
    expect(result.Skipped).toEqual([expect.objectContaining({ reason: "NOT_ESCALATED" })]);
    expect(result.Decided).toHaveLength(g.flags.length - 1);
  }
});

test("an empty or foreign decision is refused", async () => {
  const g = await find(sync);
  await expect(decide(g, { action: "START_REVIEW" }, { flags: [] })).rejects.toMatchObject({ code: "MISSING_FIELD" });
  await expect(decide(g, { action: "START_REVIEW" }, { tenantId: "other" })).rejects.toMatchObject({ code: "TENANT_ID_INVALID" });
  await expect(decide({ ...g, id: 999 }, { action: "START_REVIEW" })).rejects.toMatchObject({ code: "NON_EXISTENT_ENTITY" });
});
