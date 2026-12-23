import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { makePlace } from "../../test/fixtures";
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
