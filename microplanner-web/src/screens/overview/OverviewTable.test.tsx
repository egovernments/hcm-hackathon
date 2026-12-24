import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AreaFigures, Dashboard } from "../../api/types";
import { OverviewCard, SourceCell } from "./OverviewTable";

function area(overrides: Partial<AreaFigures>): AreaFigures {
  return {
    location_id: "loc_ha_b",
    name: "HA Beta",
    boundary_code: "TST_HA_B",
    villages: 3,
    sites: 1,
    people: 1950,
    registered: null,
    villages_missing: 0,
    people_missing: 0,
    worldpop: null,
    buildings: null,
    building_people: null,
    in_reach: null,
    buildings_by_status: {},
    open_issues: {},
    largest_gap: null,
    attention: "fine",
    reasons: [],
    ...overrides,
  };
}

// The worked example of docs/database.md, Ch 10.12 (synthetic).
const beta = area({
  registered: { value: 2140, gap_percent: 9.7 },
  villages_missing: 1,
  people_missing: 470,
  worldpop: { value: 2380, gap_percent: 22.1 },
  buildings: 417,
  building_people: { value: 1668, gap_percent: -14.5 },
  in_reach: 0.806,
  open_issues: { blocking: 1, warning: 1, info: 3 },
  largest_gap: { source: "WorldPop", percent: 22.1 },
  attention: "act",
  reasons: ["1 to decide", "WorldPop +22.1%"],
});
const dashboard: Dashboard = {
  is_built: true,
  sources: ["hcm_golden_set", "worldpop"],
  gap_limit_percent: 15,
  total: area({ location_id: null, name: "Test District", people: 4281, attention: "act" }),
  areas: [beta, area({ location_id: "loc_ha_a", name: "HA Alpha", people: 2331 })],
};

describe("SourceCell", () => {
  it("shows a source that was not loaded as a dash, never 0", () => {
    render(<SourceCell source={null} limit={15} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("marks a gap above the limit", () => {
    const { container } = render(<SourceCell source={{ value: 2380, gap_percent: 22.1 }} limit={15} />);
    expect(container).toHaveTextContent("2,380 (+22.1%)");
    expect(container.querySelector(".down")).not.toBeNull();
  });

  it("does not mark a gap within the limit", () => {
    const { container } = render(<SourceCell source={{ value: 2475, gap_percent: 6.2 }} limit={15} />);
    expect(container.querySelector(".down")).toBeNull();
  });
});

describe("OverviewCard", () => {
  it("shows each area with what it needs and why", () => {
    render(<OverviewCard dashboard={dashboard} onPickArea={vi.fn()} />);
    const row = screen.getByRole("button", { name: "HA Beta" }).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("Act")).toBeInTheDocument();
    expect(within(row).getByText("+22.1%")).toHaveClass("down"); // its largest gap, above the limit
    expect(row).toHaveTextContent("1 to decide · WorldPop +22.1%");
    expect(row).toHaveTextContent("1 village missing (470 people)");
    expect(row).toHaveTextContent("417 → 1,668 (−14.5%)");
    expect(row).toHaveTextContent("81%");
    expect(row).toHaveTextContent("5 (1 to decide)");
  });

  it("opens the sites of the area that is clicked", async () => {
    const onPickArea = vi.fn();
    render(<OverviewCard dashboard={dashboard} onPickArea={onPickArea} />);
    await userEvent.click(screen.getByRole("button", { name: "HA Alpha" }));
    expect(onPickArea).toHaveBeenCalledWith("loc_ha_a");
  });

  it("says which sources are not loaded yet, and uses the API's limit", () => {
    render(<OverviewCard dashboard={dashboard} onPickArea={vi.fn()} />);
    expect(screen.getByText(/Not loaded yet: buildings/)).toBeInTheDocument();
    expect(screen.getByText("A difference above 15% needs a look")).toBeInTheDocument();
  });
});
