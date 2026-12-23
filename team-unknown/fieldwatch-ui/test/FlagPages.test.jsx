import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FlagList } from "../src/components/FlagList.jsx";
import { useFlagList } from "../src/hooks/fieldwatch/index.js";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const flags = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i, title: `Flag ${from + i}`, severity: "low", status: "NEW", level: 1, areaPath: "d1/" }));
const show = (data, more) => {
  const onPage = vi.fn();
  render(<MemoryRouter><FlagList query={{ data, ...more }} tz="UTC" onPage={onPage} /></MemoryRouter>);
  return { onPage, press: (name) => fireEvent.click(screen.getByRole("button", { name })) };
};

test("the arrows go one page back and forward", () => {
  const { onPage, press } = show({ Flags: flags(21, 20), TotalCount: 51, offset: 20 });
  expect(screen.getByText("21–40 of 51")).toBeTruthy();
  press("Next page");
  expect(onPage).toHaveBeenLastCalledWith(40);
  press("Previous page");
  expect(onPage).toHaveBeenLastCalledWith(0);
});

test.each([["first", 0, 20, "Previous page"], ["last", 40, 11, "Next page"]])("on the %s page the arrow with nowhere to go does nothing", (_, offset, n, arrow) => {
  const { onPage, press } = show({ Flags: flags(1, n), TotalCount: 51, offset });
  press(arrow);
  expect(onPage).not.toHaveBeenCalled();
});

test("while a page loads the arrows wait, and one page needs no arrows", () => {
  const { onPage, press } = show({ Flags: flags(1, 20), TotalCount: 51, offset: 0 }, { isPlaceholderData: true });
  press("Next page");
  expect(onPage).not.toHaveBeenCalled();
  cleanup();
  show({ Flags: flags(1, 20), TotalCount: 20, offset: 0 });
  expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
});

test("old rows stay while a page loads, never while another filter does", async () => {
  vi.spyOn(S, "flags").mockImplementation((filters, offset) => (offset || filters.ruleId ? new Promise(() => {}) : Promise.resolve({ Flags: flags(1, 1), TotalCount: 51, offset })));
  const seen = {};
  const Probe = ({ filters, offset }) => { Object.assign(seen, useFlagList(filters, offset)); return null; };
  const qc = new QueryClient();
  const at = (filters, offset) => <QueryClientProvider client={qc}><Probe filters={filters} offset={offset} /></QueryClientProvider>;
  const { rerender } = render(at({}, 0));
  await vi.waitFor(() => expect(seen.data?.Flags).toHaveLength(1));
  rerender(at({}, 20));
  expect(seen.isPlaceholderData).toBe(true);
  expect(seen.data.Flags).toHaveLength(1);
  rerender(at({ ruleId: ["R"] }, 0));
  expect(seen.data).toBeUndefined();
});
