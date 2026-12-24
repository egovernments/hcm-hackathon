import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePlace } from "../../test/fixtures";
import { SiteCard } from "./SiteCard";

it("shows the extra information of a village as it was written in the file", () => {
  const site = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null });
  const village = makePlace({ extras: { Storage: "old_school", "Built in": 2004 } });
  render(
    <SiteCard
      planId="mp_test"
      site={site}
      sites={[site]}
      allVillages={[village]}
      villages={[village]}
      expand
      editable={false}
      onNumber={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
  expect(screen.getByText("Storage: old_school")).toBeInTheDocument();
  expect(screen.getByText("Built in: 2004")).toBeInTheDocument();
});

it("shows the cost in money, and the facts with where they come from (L9)", () => {
  const site = makePlace({
    id: "loc_site_a1",
    level: "site",
    name: "Site Alpha 1",
    served_by_id: null,
    values: {
      total_cost: 1_514_750,
      transport_cost: 19_500,
      staff_cost: 126_000,
      commodity_cost: 1_318_750,
      depot_distance_km: 18,
    },
  });
  site.numbers.access = { final_value: "dirt_road", unit: null, chosen: "computed", flags: ["template_default"] };
  site.numbers.depot_distance_km = { final_value: 18, unit: "km", chosen: "file", flags: [] };
  const village = makePlace({ values: { population: 900 } });
  village.numbers.residence_type = { final_value: "rural_sparse", unit: null, chosen: "computed", flags: [] };
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <SiteCard
        planId="mp_test"
        site={site}
        sites={[site]}
        allVillages={[village]}
        villages={[village]}
        expand
        editable={false}
        onNumber={vi.fn()}
        onChanged={vi.fn()}
      />
    </PlanMasterData.Provider>,
  );
  expect(screen.getByRole("button", { name: "$1,514,750" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Dirt road" })).toBeInTheDocument();
  expect(screen.getByText("(default value, not in your data)")).toBeInTheDocument();
  expect(screen.getByText("(from your data)")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Rural, sparse" })).toBeInTheDocument();
  expect(screen.getByText("(from building density)")).toBeInTheDocument();
});
