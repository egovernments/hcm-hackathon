import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Scoreboard from "../src/pages/employee/Scoreboard.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { mockRequest } from "../src/mock/server.js";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { level: 2 }, tz: "Asia/Kolkata" }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const as = (user) => sessionStorage.setItem("fw_mock_session", user);
const overrides = async (user) => {
  as(user);
  return (await mockRequest("GET", "/api/metrics")).comment_overrides;
};
const row = (data, id) => data.people.find((p) => p.user_id === id);

describe("the mock", () => {
  beforeEach(() => sessionStorage.clear());

  test("marks a supervisor who saved most warned dismissals anyway, for the district supervisor", async () => {
    const data = await overrides("dist-meera");
    expect(data).toMatchObject({ min_warned: 5, flag_share: 0.5 });
    expect(row(data, "sup-ravi")).toMatchObject({ warned: 5, overridden: 4, share: 0.8, flagged: true, role: "FIELD_SUPERVISOR" });
    expect(row(data, "sup-aisha")).toMatchObject({ warned: 1, overridden: 0, flagged: false });
    expect(data.people[0].user_id).toBe("sup-ravi");
  });

  test("field supervisors get no per-person numbers, and nobody sees their own level", async () => {
    expect(await overrides("sup-ravi")).toBeUndefined();
    expect(row(await overrides("cm-samuel"), "dist-meera")).toBeUndefined();
  });

  test("a dismissal saved anyway is counted; a comment check on another move is refused", async () => {
    as("sup-ravi");
    const flag = await mockRequest("GET", "/api/flags/1011");
    await expect(
      mockRequest("POST", "/api/flags/1011/transition", { action: "START_REVIEW", row_version: flag.row_version, comment_check: { warned: true, overridden: true, verdicts: ["too_vague"] } }),
    ).rejects.toMatchObject({ status: 422, fields: ["comment_check"] });
    await mockRequest("POST", "/api/flags/1011/transition", {
      action: "DISMISS", row_version: flag.row_version, reason_code: "OTHER", note: "Checked, fine.",
      comment_check: { warned: true, overridden: true, verdicts: ["reused"] },
    });
    expect(row(await overrides("dist-meera"), "sup-ravi")).toMatchObject({ warned: 6, overridden: 5 });
    const after = await mockRequest("GET", "/api/flags/1011");
    expect(JSON.stringify(after)).not.toContain("comment_check");
  });
});

describe("the scoreboard", () => {
  const METRICS = {
    as_of: "2026-06-12T05:30:00Z",
    current: { flags_raised: 10, open: 4, confirmed: 2, closed: 1, dismissed: 6, escalated: 0, dismissal_rate: 0.75 },
    by_rule: [],
    by_area: [],
  };
  const show = async (metrics) => {
    vi.spyOn(S, "metrics").mockResolvedValue(metrics);
    vi.spyOn(S, "brief").mockResolvedValue({ text: "Brief." });
    render(<QueryClientProvider client={new QueryClient()}><Scoreboard /></QueryClientProvider>);
    await screen.findByText("Dismissal rate");
  };

  test("lists people with the mark on the flagged one only", async () => {
    await show({
      ...METRICS,
      comment_overrides: {
        min_warned: 5, flag_share: 0.5,
        people: [
          { user_id: "sup-ravi", name: "Ravi Teja", role: "FIELD_SUPERVISOR", warned: 5, overridden: 4, share: 0.8, flagged: true },
          { user_id: "sup-aisha", name: "Aisha Bello", role: "FIELD_SUPERVISOR", warned: 1, overridden: 0, share: 0, flagged: false },
        ],
      },
    });
    const table = screen.getByRole("table", { name: /saved anyway/ });
    const [, ravi, aisha] = within(table).getAllByRole("row");
    expect(ravi.textContent).toContain("Ravi Teja");
    expect(ravi.textContent).toContain("80%");
    expect(within(ravi).getByText("Worth a look")).toBeTruthy();
    expect(within(aisha).queryByText("Worth a look")).toBeNull();
    expect(screen.getByText(/never a verdict/)).toBeTruthy();
  });

  test("without per-person numbers the card is not shown", async () => {
    await show(METRICS);
    expect(screen.queryByText("Dismissed anyway after a comment warning")).toBeNull();
  });
});
