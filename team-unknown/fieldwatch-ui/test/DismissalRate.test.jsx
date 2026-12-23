import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Scoreboard from "../src/pages/employee/Scoreboard.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { mockRequest } from "../src/mock/server.js";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { level: 1 }, tz: "Asia/Kolkata" }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The engine's answer after one flag was closed and one dismissed out of 65.
const ENGINE = {
  as_of: "2026-06-14T00:00:00Z",
  current: { flags_raised: 65, open: 63, confirmed: 1, closed: 1, dismissed: 1, escalated: 0, dismissal_rate: 0.5 },
  by_rule: [
    { rule_id: "R-RATE-01", title: "Deliveries too fast", flags: 40, open: 38, confirmed: 1, closed: 1, dismissed: 1, dismissal_rate: 0.5 },
    { rule_id: "R-SKIP-01", title: "Part of the area skipped", flags: 25, open: 25, confirmed: 0, closed: 0, dismissed: 0, dismissal_rate: null },
  ],
  by_area: [],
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
  await show({ ...ENGINE, current: { ...ENGINE.current, confirmed: 0, closed: 0, dismissed: 0, dismissal_rate: null } });
  expect(screen.getByText("No flag is confirmed or dismissed yet.")).toBeTruthy();
});

describe("the mock", () => {
  beforeEach(() => sessionStorage.setItem("fw_mock_session", "cm-samuel"));

  test("computes the rate as the engine does, in total, per rule and per area", async () => {
    const m = await mockRequest("GET", "/api/metrics");
    const expected = (x) => (x.confirmed + x.dismissed ? +(x.dismissed / (x.confirmed + x.dismissed)).toFixed(3) : null);
    for (const x of [m.current, ...m.by_rule, ...m.by_area]) {
      expect(typeof x.confirmed).toBe("number");
      expect(x.dismissal_rate).toBe(expected(x));
    }
    // Undecided flags are left out: dividing by every flag gives a different answer.
    expect(m.current.confirmed + m.current.dismissed).toBeLessThan(m.current.flags_raised);
    expect(m.current.dismissal_rate).not.toBe(+(m.current.dismissed / m.current.flags_raised).toFixed(3));
  });
});
