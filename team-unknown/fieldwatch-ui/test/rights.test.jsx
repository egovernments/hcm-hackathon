// A flag nobody handled in time is reported: those above the field see only such flags, and nobody can change them. All data is made up.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { useFlag, useGroup, useGroups } from "../src/hooks/fieldwatch/index.js";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { mayAct } from "../src/utils/rights.js";
import { as, call, flag } from "./mockCall.js";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const user = (level) => ({ assignments: [{ areaPath: "d1/", level }] });
const at = (level, more) => ({ id: 1, level, areaPath: "d1/b1/a1/", status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"], ...more });
const read = async (hook, me) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], me);
  const { result } = renderHook(hook, { wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data;
};
const open = (path) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>);

test("only the field supervisor changes a flag, and only until it is reported", () => {
  expect([1, 2, 3].map((l) => mayAct(at(l), user(1)))).toEqual([true, false, false]);
  for (const above of [2, 3, 4]) expect([1, 2, 3].some((l) => mayAct(at(l), user(above)))).toBe(false);
});

test("the engine still sends steps for a reported flag; nobody is offered them", async () => {
  const trail = [{ action: "CREATED" }, { action: "ESCALATED", at: 1 }, { action: "ESCALATED", at: 2 }];
  vi.spyOn(S, "flag").mockResolvedValue(at(3, { trail }));
  for (const level of [1, 2, 3, 4]) {
    const seen = await read(() => useFlag(1), user(level));
    expect(seen).toMatchObject({ allowedActions: [], readOnlyReason: expect.stringContaining("reported to the district supervisor and the campaign manager") });
    expect(seen.trail).toEqual(trail.slice(0, 2)); // reported once, however many levels the engine went
  }
  S.flag.mockResolvedValue(at(1));
  expect((await read(() => useFlag(1), user(1))).allowedActions).toEqual(["CONFIRM", "DISMISS"]);
});

test("a group decision leaves out the reported flags, and a reported single flag has no Start review", async () => {
  const flags = [{ id: 1, status: "NEW", canAct: true }, { id: 2, status: "IN_REVIEW", canAct: true }];
  vi.spyOn(S, "group").mockResolvedValue({ id: 5, escalated: true, canAct: true, status: "NEW", allowedActions: ["START_REVIEW", "DISMISS"], flags });
  const levels = vi.spyOn(S, "flagsInFull").mockResolvedValue([at(2, { status: "NEW" }), at(1, { id: 2 })]);
  expect(await read(() => useGroup(5), user(1))).toMatchObject({ status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"], flags: [{ canAct: false }, { canAct: true }] });
  levels.mockResolvedValue([at(2), at(2, { id: 2 })]);
  expect(await read(() => useGroup(5), user(1))).toMatchObject({ canAct: false, allowedActions: [] });
  vi.spyOn(S, "groups").mockResolvedValue({ Cases: [{ flagId: 1, escalated: true, canAct: true }, { flagId: 2, escalated: false, canAct: true }] });
  expect((await read(() => useGroups("", true), user(1))).Cases.map((c) => c.canAct)).toEqual([false, true]);
});

test("the sample server refuses any change to a reported flag", async () => {
  as("cm-samuel");
  const { Flags } = await call("/flag/v1/_search", { Flag: { escalated: true } }, { limit: 50, offset: 0 });
  expect(Flags.length).toBeGreaterThan(0);
  for (const id of ["sup-aisha", "sup-ravi", "dist-meera", "cm-samuel"]) {
    as(id);
    for (const { id: flagId } of Flags) {
      const own = await flag(flagId);
      if (!own) continue;
      expect(own.allowedActions).toEqual([]);
      await expect(call("/flag/v1/_update", { Flag: { id: own.id, tenantId: own.tenantId, rowVersion: own.rowVersion, context: { finding: "x" } } })).rejects.toMatchObject({ code: "NOT_ESCALATED" });
    }
  }
});

test.each(["dist-meera", "cm-samuel"])("%s sees the reported flags and nothing else", async (id) => {
  as(id);
  open("/");
  expect(await screen.findByRole("heading", { level: 1, name: "Reported flags" }, { timeout: 5_000 })).toBeTruthy();
  const cards = within(screen.getByRole("group", { name: "Show flags by status" })).getAllByRole("button");
  expect(cards.map((b) => b.querySelector(".label").textContent)).toEqual(["Reported", "High severity", "Review not started", "Not closed in time"]);
  expect(cards[0].getAttribute("aria-pressed")).toBe("true");
  const rows = () => [...document.querySelectorAll(".fw-queue tbody tr")];
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  for (const card of cards) {
    fireEvent.click(card);
    await waitFor(() => expect(document.querySelector(".fw-queue-bar").textContent).toMatch(new RegExp(`^${card.querySelector("b").textContent} flag`)));
    rows().forEach((r) => { expect(within(r).getByText("Reported")).toBeTruthy(); expect(within(r).queryByText("Start review")).toBeNull(); });
  }
  expect(screen.queryByRole("button", { name: "Grouped" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask FieldWatch" })).toBeNull();
}, 15_000);

test("a flag that was not reported does not open for those above the field", async () => {
  as("dist-meera");
  const { Flags } = await call("/flag/v1/_search", { Flag: { escalated: false } }, { limit: 1, offset: 0 });
  open(`/flags/${Flags[0].id}`);
  expect(await screen.findByText("This flag was not reported", {}, { timeout: 5_000 })).toBeTruthy();
});
