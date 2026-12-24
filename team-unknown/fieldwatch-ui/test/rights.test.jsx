// An escalated flag belongs to the level it was sent to; the levels below can only read it. All data is made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { lastView } from "../src/components/FlagGroups.jsx";
import { useFlag, useGroup } from "../src/hooks/fieldwatch/index.js";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { isPassedOn, mayAct } from "../src/utils/rights.js";
import { as, call, flag } from "./mockCall.js";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};
beforeEach(() => { Object.keys(lastView).forEach((k) => delete lastView[k]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const FIELD = { assignments: [{ areaPath: "d1/b1/", level: 1 }] };
const DISTRICT = { assignments: [{ areaPath: "d1/", level: 2 }] };
const at = (level, more) => ({ id: 1, level, areaPath: "d1/b1/a1/", status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"], ...more });
const read = async (hook, me) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], me);
  const { result } = renderHook(hook, { wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data;
};

test("only the level a flag is at may change it", () => {
  expect([1, 2, 3].map((l) => mayAct(at(l), FIELD))).toEqual([true, false, false]);
  expect([1, 2, 3].map((l) => mayAct(at(l), DISTRICT))).toEqual([false, true, false]);
  expect([1, 2, 3].map((l) => isPassedOn(at(l), DISTRICT))).toEqual([false, false, true]);
  const both = { assignments: [...FIELD.assignments, ...DISTRICT.assignments] };
  expect([1, 2, 3].map((l) => mayAct(at(l), both))).toEqual([true, true, false]);
});

test("the engine still sends steps to the level below; the flag's page does not offer them", async () => {
  vi.spyOn(S, "flag").mockResolvedValue(at(2));
  expect(await read(() => useFlag(1), FIELD)).toMatchObject({ allowedActions: [], readOnlyReason: "Escalated to the district supervisor. You can read it, but no longer change it." });
  expect((await read(() => useFlag(1), DISTRICT)).allowedActions).toEqual(["CONFIRM", "DISMISS"]);
  S.flag.mockResolvedValue(at(2, { status: "CLOSED", allowedActions: [] }));
  expect((await read(() => useFlag(1), FIELD)).readOnlyReason).toBeUndefined();
});

test("the country's account (level 4) acts on the flags that reached the last level", () => {
  const country = { assignments: [{ areaPath: "d1/", level: 4 }] };
  expect([1, 2, 3].map((l) => mayAct(at(l), country))).toEqual([false, false, true]);
  expect([1, 2, 3].some((l) => isPassedOn(at(l), country))).toBe(false);
});

test("a group decision leaves out the flags that went up", async () => {
  const flags = [{ id: 1, status: "NEW", canAct: true }, { id: 2, status: "IN_REVIEW", canAct: true }];
  vi.spyOn(S, "group").mockResolvedValue({ id: 5, escalated: true, canAct: true, status: "NEW", allowedActions: ["START_REVIEW", "DISMISS"], flags });
  const levels = vi.spyOn(S, "flagsInFull").mockResolvedValue([at(2, { status: "NEW" }), at(1, { id: 2 })]);
  expect(await read(() => useGroup(5), FIELD)).toMatchObject({ status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"], flags: [{ canAct: false, passedOn: true }, { canAct: true }] });
  levels.mockResolvedValue([at(2), at(2, { id: 2 })]);
  expect(await read(() => useGroup(5), FIELD)).toMatchObject({ canAct: false, allowedActions: [] });
});

test("the sample server refuses a change by the level below", async () => {
  as("cm-samuel");
  const { Flags } = await call("/flag/v1/_search", { Flag: { escalated: true, status: ["NEW", "IN_REVIEW"] } }, { limit: 50, offset: 0 });
  const up = Flags.find((f) => f.level === 2);
  for (const user of ["sup-aisha", "sup-ravi"]) {
    as(user);
    const own = await flag(up.id);
    if (!own) continue;
    expect(own.allowedActions).toEqual([]);
    await expect(call("/flag/v1/_update", { Flag: { id: own.id, tenantId: own.tenantId, rowVersion: own.rowVersion, context: { finding: "x" } } })).rejects.toMatchObject({ code: "NOT_ESCALATED" });
    return;
  }
  throw new Error("no field supervisor sees the flag");
});

test.each([["sup-aisha", "Open"], ["dist-meera", "Escalated"], ["cm-samuel", "Escalated"]])("%s starts on %s", async (user, card) => {
  as(user);
  const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>);
  const on = async () => within(await screen.findByRole("group", { name: "Show flags by status" }, { timeout: 5_000 })).getAllByRole("button", { pressed: true }).map((b) => b.querySelector(".label").textContent);
  show();
  expect(await on()).toEqual([card]);
  cleanup();
  lastView[user] = "grouped"; // back from a group: the groups are on the Open card
  show();
  expect(await on()).toEqual(["Open"]);
}, 15_000);
