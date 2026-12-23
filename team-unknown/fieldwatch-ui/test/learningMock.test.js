// Learned rules and the morning's advice in the mock, as the engine answers them. All data is made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

let as, call;
beforeEach(async () => {
  vi.resetModules();
  ({ as, call } = await import("./mockCall.js"));
  as("cm-samuel");
});
afterEach(() => vi.restoreAllMocks());

test("an analysis runs, suggests rules, and each one is decided once", async () => {
  expect(await call("/suggestion/v1/_search")).toMatchObject({ ready: true, lastRun: null, Suggestions: [] });
  expect((await call("/suggestion/v1/_create")).lastRun.status).toBe("RUNNING");
  const later = Date.now() + 5000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  const { lastRun, Suggestions } = await call("/suggestion/v1/_search");
  expect(lastRun).toMatchObject({ status: "DONE", suggested: Suggestions.length });
  const [a, b] = Suggestions;
  const decide = (Suggestion, workflow) => call("/suggestion/v1/_update", { Suggestion, workflow });
  await expect(decide({ id: a.id, limit: 999 }, { action: "ACCEPT" })).rejects.toMatchObject({ code: "BAD_LIMIT" });
  await expect(decide({ id: b.id }, { action: "REJECT", comments: " " })).rejects.toMatchObject({ code: "MISSING_FIELD" });
  expect((await decide({ id: a.id, limit: a.options[0].limit }, { action: "ACCEPT" })).Suggestion).toMatchObject({ status: "ACCEPTED", limit: a.options[0].limit });
  await expect(decide({ id: a.id }, { action: "ACCEPT" })).rejects.toMatchObject({ code: "CHANGED" });
  expect((await call("/suggestion/v1/_search")).Suggestions.map((s) => s.status)).toEqual(["ACCEPTED", "PENDING", "PENDING"]);
});

test("only a campaign manager sees learned rules", async () => {
  as("sup-aisha");
  await expect(call("/suggestion/v1/_search")).rejects.toMatchObject({ status: 403 });
});

test("the advice is for the user's own areas, from the day before", async () => {
  as("sup-ravi");
  const { Advice, forDay, fromDay } = await call("/advice/v1/_search");
  expect(Advice.length).toBeGreaterThan(0);
  expect(Advice.every((a) => a.areaPath.startsWith("d1/b2/"))).toBe(true);
  expect(Date.parse(forDay) - Date.parse(fromDay)).toBe(86_400_000);
});
