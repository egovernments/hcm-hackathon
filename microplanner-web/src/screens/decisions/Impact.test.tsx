import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePreview } from "../../test/fixtures";
import { Impact } from "./Impact";

afterEach(() => vi.restoreAllMocks());

it("says what a yes costs or saves first, in the plan's currency", async () => {
  vi.spyOn(api, "previewDecision").mockResolvedValue(
    makePreview({
      totals: [
        { field: "trips", label: "Transport trips", unit: "trips", before: 12, after: 2 },
        { field: "transport_cost", label: "Transport cost", unit: "money", before: 45_000, after: 13_800 },
      ],
    }),
  );
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <Impact planId="mp_test" issueId="iss_1" no="The site keeps its motorbike." />
    </PlanMasterData.Provider>,
  );
  const yes = (await screen.findByText(/Transport cost: −31,200 XAF/)).closest("ul") as HTMLElement;
  const lines = within(yes)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
  expect(lines).toEqual(["Transport cost: −31,200 XAF (45,000 XAF → 13,800 XAF)", "Transport trips: 12 → 2"]);
});
