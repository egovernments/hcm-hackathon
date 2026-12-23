import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DayAdvice } from "../src/components/DayAdvice.jsx";
import { FlagList, toQuery } from "../src/components/FlagList.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

vi.mock("../src/services/fieldwatch/FieldWatchService.js", () => ({ FieldWatchService: { dayAdvice: vi.fn() } }));
beforeEach(() => {
  const saved = new Map();
  vi.stubGlobal("localStorage", { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const item = (id, more) => ({ id, area_path: `d1/b${id}/`, title: `Title ${id}`, message: "Made-up message.", step: "Talk to the team.", source: "AI", ...more });
const DAY = { for_day: "2026-01-15", from_day: "2026-01-14", compared_with: "LAST_CAMPAIGN", items: [item(1), item(2), item(3), item(4, { source: "STANDARD" })] };
const showAdvice = (props) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DayAdvice {...props} /></QueryClientProvider>);

test("shows the most important advice, and the rest on request", async () => {
  S.dayAdvice.mockResolvedValue(DAY);
  const onSelectArea = vi.fn();
  showAdvice({ areas: [{ area_path: "d1/b1/", name: "Made-up block" }], onSelectArea });
  expect(await screen.findByText("Title 1")).toBeTruthy();
  expect(screen.getByText(/14 January, compared with the last campaign/)).toBeTruthy();
  expect(screen.queryByText("Title 4")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
  expect(screen.getByText("Title 4").textContent).not.toContain("AI-written");
  fireEvent.click(screen.getByRole("button", { name: "Show flags in Made-up block" }));
  expect(onSelectArea).toHaveBeenCalledWith("d1/b1/");
});

test("stays folded for that day only", async () => {
  S.dayAdvice.mockResolvedValue(DAY);
  showAdvice();
  fireEvent.click(await screen.findByRole("button", { name: "Before you start today" }));
  expect(screen.getByRole("button", { name: "Before you start today" }).getAttribute("aria-expanded")).toBe("false");
  cleanup();
  S.dayAdvice.mockResolvedValue({ ...DAY, for_day: "2026-01-16" });
  showAdvice();
  expect((await screen.findByRole("button", { name: "Before you start today" })).getAttribute("aria-expanded")).toBe("true");
});

test("shows nothing on the first day or with an older engine", async () => {
  for (const answer of [() => Promise.resolve({ for_day: "2026-01-14", from_day: null, items: [] }), () => Promise.reject(new ApiError(404, { message: "x" }))]) {
    S.dayAdvice.mockImplementation(answer);
    const { container } = showAdvice();
    await vi.waitFor(() => expect(S.dayAdvice).toHaveBeenCalled());
    expect(container.textContent).toBe("");
    cleanup();
  }
});

const flag = (id, more) => ({ id, title: `Flag ${id}`, severity: "high", status: "NEW", level: 1, area_path: "d1/", ...more });
const list = (page, props) => render(<FlagList query={{ data: { pages: [page] } }} onSelect={() => {}} tz="Asia/Kolkata" {...props} />);

test("says why a flag comes first, and lets the user switch back", () => {
  const onOrder = vi.fn();
  list({ total: 2, suggested_order: true, items: [flag(1, { priority: "FIRST", because: ["FAR_ABOVE_LIMIT", "OFTEN_CONFIRMED"] }), flag(2, { priority: "NORMAL", because: [] })] },
    { order: "suggested", onOrder });
  expect(screen.getByText("Look at first")).toBeTruthy();
  expect(screen.getByText("far above the limit · flags like this were often confirmed")).toBeTruthy();
  expect(screen.getByText(/in the order AI suggests/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "By severity" }));
  expect(onOrder).toHaveBeenCalledWith("urgent");
  expect(toQuery({ view: "open", order: "suggested" }).sort).toBe("suggested");
  expect(toQuery({ view: "open", order: "urgent" }).sort).toBeUndefined();
});

test("without the agent the list looks as before", () => {
  list({ total: 2, items: [flag(1), flag(2)] }, { order: "suggested", onOrder: () => {} });
  expect(screen.queryByRole("button", { name: "Suggested" })).toBeNull();
  expect(screen.getByText(/most urgent first/)).toBeTruthy();
});
