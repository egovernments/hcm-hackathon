import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { AreaFigures } from "../../api/types";
import { makeArea, makeDashboard, makePlan } from "../../test/fixtures";
import { OverviewPage } from "./OverviewPage";

const GAPS: Record<string, AreaFigures["largest_gap"]> = {
  Near: { source: "WorldPop", percent: 4 },
  Nothing: null,
  Few: { source: "buildings", percent: -38 },
  Many: { source: "last campaign", percent: 22.1 },
};

describe("OverviewPage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists the largest gap first, and districts without a source last", async () => {
    vi.spyOn(api, "microplans").mockResolvedValue(
      Object.keys(GAPS).map((name) => makePlan({ id: name, boundary_name: name, status: "final" })),
    );
    vi.spyOn(api, "dashboard").mockImplementation((id) =>
      Promise.resolve(makeDashboard({ total: makeArea({ location_id: null, largest_gap: GAPS[id] }) })),
    );
    render(<OverviewPage id={null} />);
    await screen.findByRole("button", { name: "Few" });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Few", "Many", "Near", "Nothing"]);
    expect(screen.getByText("−38%")).toHaveClass("down");
  });
});
