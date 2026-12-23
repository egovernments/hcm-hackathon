import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Scoreboard from "../src/pages/employee/Scoreboard.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { as, call, flag as getFlag, metrics } from "./mockCall.js";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { level: 2 }, tz: "Asia/Kolkata" }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const overrides = async (user) => {
  as(user);
  return (await metrics()).commentOverrides;
};
const row = (data, id) => data.people.find((p) => p.userId === id);

describe("the mock", () => {
  beforeEach(() => sessionStorage.clear());

  test("marks a supervisor who saved most warned dismissals anyway, for the district supervisor", async () => {
    const data = await overrides("dist-meera");
    expect(data).toMatchObject({ minWarned: 5, flagShare: 0.5 });
    expect(row(data, "sup-ravi")).toMatchObject({ warned: 5, overridden: 4, share: 0.8, flagged: true, role: "FIELD_SUPERVISOR" });
    expect(row(data, "sup-aisha")).toMatchObject({ warned: 1, overridden: 0, flagged: false });
    expect(data.people[0].userId).toBe("sup-ravi");
  });

  test("field supervisors get no per-person numbers, and nobody sees their own level", async () => {
    expect(await overrides("sup-ravi")).toBeUndefined();
    expect(row(await overrides("cm-samuel"), "dist-meera")).toBeUndefined();
  });

  test("a dismissal saved anyway is counted; a comment check on another move is refused", async () => {
    as("sup-ravi");
    const flag = await getFlag(1011);
    const key = { id: flag.id, tenantId: flag.tenantId, rowVersion: flag.rowVersion };
    await expect(
      call("/flag/v1/_update", { Flag: key, workflow: { action: "START_REVIEW", commentCheck: { warned: true, overridden: true, verdicts: ["too_vague"] } } }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_ENTITY", fields: ["workflow.commentCheck"] });
    await call("/flag/v1/_update", {
      Flag: key,
      workflow: { action: "DISMISS", reasonCode: "OTHER", comments: "Checked, fine.", commentCheck: { warned: true, overridden: true, verdicts: ["reused"] } },
    });
    expect(row(await overrides("dist-meera"), "sup-ravi")).toMatchObject({ warned: 6, overridden: 5 });
    as("sup-ravi");
    expect(JSON.stringify(await getFlag(1011))).not.toContain("commentCheck");
  });
});

describe("the scoreboard", () => {
  const METRICS = {
    asOf: Date.parse("2026-06-12T05:30:00Z"),
    current: { flagsRaised: 10, open: 4, confirmed: 2, closed: 1, dismissed: 6, escalated: 0, dismissalRate: 0.75 },
    byRule: [],
    byArea: [],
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
      commentOverrides: {
        minWarned: 5, flagShare: 0.5,
        people: [
          { userId: "sup-ravi", name: "Ravi Teja", role: "FIELD_SUPERVISOR", warned: 5, overridden: 4, share: 0.8, flagged: true },
          { userId: "sup-aisha", name: "Aisha Bello", role: "FIELD_SUPERVISOR", warned: 1, overridden: 0, share: 0, flagged: false },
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
