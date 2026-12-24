import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { Mapping } from "../../api/types";
import {
  makeArea,
  makeComparison,
  makeDashboard,
  makeIssue,
  makePlace,
  makePlan,
  makeSummary,
} from "../../test/fixtures";
import { FirstPlan } from "./FirstPlan";

const site = makePlace({
  id: "loc_site_a1",
  level: "site",
  name: "Site Alpha 1",
  parent_id: "loc_ha_a",
  served_by_id: null,
  values: { population: 900, nets: 450, teams: 1, trips: 3, transport_mode: "pickup" },
});
const village = makePlace({ values: { population: 900, nets: 450 } });

describe("FirstPlan", () => {
  beforeEach(() => {
    vi.spyOn(api, "plan").mockResolvedValue(makeSummary({ population: 900, nets: 450, teams: 1, trips: 3 }));
    vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
    vi.spyOn(api, "allLocations").mockResolvedValue([site, village]);
    vi.spyOn(api, "issues").mockResolvedValue([makeIssue(), makeIssue({ id: "iss_2" })]);
    vi.spyOn(api, "rates").mockResolvedValue([]);
    vi.spyOn(api, "mapping").mockResolvedValue({ fields: [] } as unknown as Mapping);
    vi.spyOn(api, "story").mockResolvedValue([]);
    vi.spyOn(api, "outlines").mockResolvedValue([]);
    vi.spyOn(api, "allComparison").mockResolvedValue([makeComparison()]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = "";
  });

  it("gives the answer first, and leads to the topics", async () => {
    render(<FirstPlan plan={makePlan()} onChange={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "450 nets for 900 people" })).toBeInTheDocument();
    expect(await screen.findByText(/1 of 1 villages agree with the last campaign/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Review 1 topic" }));
    expect(window.location.hash).toBe("#/p/mp_test/review");
  });

  it("shows the sites of a plan with one health area, and how a number of a site was made", async () => {
    vi.spyOn(api, "location").mockResolvedValue({ ...site, numbers: {} });
    render(<FirstPlan plan={makePlan()} onChange={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Site Alpha 1" }));
    const numbers = within(screen.getByRole("region", { name: "The numbers" }));
    expect(numbers.getByRole("heading", { name: "Site Alpha 1" })).toBeInTheDocument();
    await userEvent.click(numbers.getByRole("button", { name: /450. See how it was made/ }));
    expect(api.location).toHaveBeenCalledWith("mp_test", "loc_site_a1");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("compares the health areas when there are several, and opens the one of the overview", async () => {
    const values = { population: 900, nets: 450, teams: 1, trips: 3 };
    vi.spyOn(api, "plan").mockResolvedValue({
      ...makeSummary(values),
      areas: [
        { location_id: "loc_ha_a", name: "HA Alpha", boundary_code: "TST_A", values },
        { location_id: "loc_ha_b", name: "HA Beta", boundary_code: "TST_B", values },
      ],
    });
    vi.spyOn(api, "dashboard").mockResolvedValue(
      makeDashboard({
        areas: [
          makeArea({ registered: { value: 700, gap_percent: -22.2 } }),
          makeArea({ location_id: "loc_ha_b", registered: { value: 890, gap_percent: -1.1 } }),
        ],
      }),
    );
    render(<FirstPlan plan={makePlan()} area="loc_ha_a" onChange={vi.fn()} />);
    const numbers = within(await screen.findByRole("region", { name: "The numbers" }));
    expect(numbers.getByRole("heading", { name: "HA Alpha" })).toBeInTheDocument();
    expect(numbers.getByText("Site Alpha 1")).toBeInTheDocument();
    expect(screen.getByText("Check, −22.2%")).toBeInTheDocument();
    expect(screen.getByText("−1.1%")).toBeInTheDocument();
    await userEvent.click(numbers.getByRole("button", { name: "Whole plan" }));
    expect(numbers.getByRole("heading", { name: "Whole plan" })).toBeInTheDocument();
  });
});
