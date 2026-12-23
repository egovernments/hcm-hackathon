// What the engine's flag list leaves out, and how the dashboard fills it in. All data is made up.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, renderHook, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FlagList } from "../src/components/FlagList.jsx";
import { useAreaName, useFlagList, useMetrics } from "../src/hooks/fieldwatch/index.js";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ruleChanges, ruleSentence, withAreaNames } from "../src/utils/format.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ME = { assignments: [{ areaPath: "d1/", level: 2 }], areas: [{ areaPath: "d1/", name: "Made-up district" }] };
const row = (id, more) => ({ id, rowVersion: 1, ruleId: "R-RATE-01", title: "t", severity: "high", level: 2, status: "IN_REVIEW", areaPath: "d1/b1/", eventAt: 0, ...more });
function List() {
  const nameOf = useAreaName();
  return <FlagList query={useFlagList({}, 0)} now={null} tz="UTC" me={ME} nameOf={nameOf} />;
}
const show = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["me"], ME);
  render(<QueryClientProvider client={qc}><MemoryRouter><List /></MemoryRouter></QueryClientProvider>);
};
const line = async (id) => within((await screen.findByText(`#${id}`)).closest("tr"));

test("numbers and the closing deadline come from a search by id; who may act from level and area", async () => {
  vi.spyOn(S, "flags").mockResolvedValue({ TotalCount: 2, offset: 0, Flags: [row(1), row(2, { level: 1, status: "NEW" })] });
  vi.spyOn(S, "summary").mockResolvedValue({ areas: [{ areaPath: "d1/b1/", name: "Made-up block" }] });
  const full = vi.spyOn(S, "flagsInFull").mockResolvedValue([row(1, { measured: 28, threshold: 20, closeDueAt: 3_600_000 }), row(2, { measured: 21, threshold: 20 })]);
  show();
  await waitFor(async () => expect((await line(1)).getByText(/28 deliveries in 10 min · limit 20/)).toBeTruthy());
  expect(full).toHaveBeenCalledTimes(1);
  expect(full).toHaveBeenCalledWith([1, 2]);
  expect((await line(1)).getByText(/^Close by/)).toBeTruthy();
  expect((await line(1)).getByRole("link").textContent).toBe("Validate");
  expect((await line(1)).queryByText("Read only")).toBeNull();
  expect((await line(2)).getByRole("link").textContent).toBe("View"); // it has not reached level 2
  expect((await line(2)).getByText("Read only")).toBeTruthy();
  expect((await line(2)).getByText("Made-up block")).toBeTruthy();
});

test("the list still shows when the numbers cannot be read, and a full list asks for nothing more", async () => {
  const list = vi.spyOn(S, "flags").mockResolvedValue({ TotalCount: 1, offset: 0, Flags: [row(1)] });
  vi.spyOn(S, "summary").mockResolvedValue({ areas: [] });
  const full = vi.spyOn(S, "flagsInFull").mockRejectedValue(new Error("x"));
  show();
  await waitFor(() => expect(full).toHaveBeenCalled());
  expect((await line(1)).getByText("b1")).toBeTruthy();
  cleanup();
  full.mockClear();
  list.mockResolvedValue({ TotalCount: 1, offset: 0, Flags: [row(1, { measured: 28, threshold: 20 })] });
  show();
  await line(1);
  expect(full).not.toHaveBeenCalled();
});

test("area codes in the engine's sentences become names, whole codes only", () => {
  const names = { "d1/": "District", "d1/b1/": "Block" };
  expect(withAreaNames("What is open in d1/b1?", names)).toBe("What is open in Block?");
  expect(withAreaNames("d1/b1/ and d1/", names)).toBe("Block and District");
  expect(withAreaNames("d1/b12, d1/b1/a3/ and xd1", names)).toBe("d1/b12, d1/b1/a3/ and xd1");
});

test("the scoreboard asks with no criteria of its own, which the engine would refuse", async () => {
  const metrics = vi.spyOn(S, "metrics").mockResolvedValue({ byRule: [] });
  const wrapper = ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
  renderHook(() => useMetrics(), { wrapper });
  await waitFor(() => expect(metrics).toHaveBeenCalled());
  expect(metrics.mock.calls[0]).toEqual([]);
});

test("one measure with a limit for workers and one for stores stays two conditions", () => {
  const when = [{ metric: "days_open", op: "GTE", limit: 3, subject: "WORKER" }, { metric: "days_open", op: "GTE", limit: 7, subject: "AREA" }];
  expect(ruleSentence({ when, params: {} })).toBe("At least 3 days without confirmation to or from a worker, or at least 7 days without confirmation between two stores.");
  expect(ruleChanges({ when, params: {} }, { when, params: {} })).toEqual([]);
  const changed = [when[0], { ...when[1], limit: 9 }];
  expect(ruleChanges({ when: changed, params: {} }, { when, params: {} })).toEqual(["Days without confirmation between two stores at least 7 → at least 9"]);
});
