import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Scoreboard from "../src/pages/employee/Scoreboard.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";
import { as, metrics } from "./mockCall.js";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { level: 1 }, tz: "Asia/Kolkata" }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The engine's answer after one flag was closed and one dismissed out of 65.
const ENGINE = {
  asOf: Date.parse("2026-06-14T00:00:00Z"),
  current: { flagsRaised: 65, open: 63, confirmed: 1, closed: 1, dismissed: 1, escalated: 0, dismissalRate: 0.5 },
  byRule: [
    { ruleId: "R-RATE-01", title: "Deliveries too fast", flags: 40, closed: 1, confirmed: 1, dismissed: 1, dismissalRate: 0.5 },
    { ruleId: "R-SKIP-01", title: "Part of the area skipped", flags: 25, closed: 0, confirmed: 0, dismissed: 0, dismissalRate: null },
  ],
  byArea: [],
};

async function show(metrics) {
  vi.spyOn(S, "metrics").mockResolvedValue(metrics);
  vi.spyOn(S, "brief").mockResolvedValue({ text: "Brief." });
  render(<QueryClientProvider client={new QueryClient()}><Scoreboard /></QueryClientProvider>);
  await screen.findByText("Dismissal rate");
}

test("the rate counts out of confirmed or dismissed flags, not every flag raised", async () => {
  await show(ENGINE);
  expect(screen.getByText("1 of 2 confirmed or dismissed flags was a false alarm. Falls after tuning.")).toBeTruthy();
  expect(screen.queryByText(/of 65 flags/)).toBeNull();
  const rows = screen.getAllByRole("listitem");
  expect(rows[0].textContent).toContain("50% (1/2)");
  expect(rows[0].title).toBe("Deliveries too fast: 1 of 2 confirmed or dismissed flags dismissed");
  expect(rows[1].textContent.trim()).toMatch(/–$/);
  expect(rows[1].textContent).not.toContain("(0/0)");
});

test("with nothing decided yet the rate is empty and says why", async () => {
  await show({ ...ENGINE, current: { ...ENGINE.current, confirmed: 0, closed: 0, dismissed: 0, dismissalRate: null } });
  expect(screen.getByText("No flag is confirmed or dismissed yet.")).toBeTruthy();
});

test("one decided flag reads as a sentence, and the date is shown", async () => {
  await show({ ...ENGINE, current: { ...ENGINE.current, confirmed: 1, dismissed: 0, dismissalRate: 0 } });
  expect(screen.getByText("The one flag confirmed or dismissed was not a false alarm. Falls after tuning.")).toBeTruthy();
  expect(screen.getByText(/14 Jun, 05:30 campaign time/)).toBeTruthy();
});

test("no brief card when the engine answers that it has no such call", async () => {
  vi.spyOn(S, "metrics").mockResolvedValue(ENGINE);
  vi.spyOn(S, "brief").mockRejectedValue(new ApiError(404, { code: "INVALID", message: "There is no such call.", fields: [] }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Scoreboard /></QueryClientProvider>);
  await screen.findByText("Dismissal rate");
  await waitFor(() => expect(screen.queryByText(/End-of-day brief/)).toBeNull());
  expect(screen.queryByText("Not found")).toBeNull();
});

describe("the mock", () => {
  beforeEach(() => as("cm-samuel"));

  test("computes the rate as the engine does, in total, per rule and per area", async () => {
    const m = await metrics();
    const expected = (x) => (x.confirmed + x.dismissed ? +(x.dismissed / (x.confirmed + x.dismissed)).toFixed(3) : null);
    for (const x of [m.current, ...m.byRule, ...m.byArea]) {
      expect(typeof x.confirmed).toBe("number");
      expect(x.dismissalRate).toBe(expected(x));
    }
    // Undecided flags are left out: dividing by every flag gives a different answer.
    expect(m.current.confirmed + m.current.dismissed).toBeLessThan(m.current.flagsRaised);
    expect(m.current.dismissalRate).not.toBe(+(m.current.dismissed / m.current.flagsRaised).toFixed(3));
  });
});
