import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { LocationDetail } from "../../api/types";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePlace } from "../../test/fixtures";
import { VillageActions } from "./PlanEdits";

afterEach(() => vi.restoreAllMocks());

it("shows what moving a village would change before it is moved", async () => {
  const preview = vi.spyOn(api, "previewMove").mockResolvedValue({
    totals: [{ field: "total_cost", label: "Total cost", unit: "money", before: 100_000, after: 92_000 }],
  });
  const move = vi.spyOn(api, "moveSettlement").mockResolvedValue({} as LocationDetail);
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const sites = [
    makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null }),
    makePlace({ id: "loc_site_a2", level: "site", name: "Site Alpha 2", served_by_id: null }),
  ];
  const user = userEvent.setup();
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <VillageActions planId="mp_test" village={makePlace()} sites={sites} onChanged={onChanged} />
    </PlanMasterData.Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Move" }));
  await user.selectOptions(screen.getByLabelText("Move to"), "loc_site_a2");
  expect(await screen.findByText(/Total cost: −8,000 XAF/)).toBeInTheDocument();
  expect(preview).toHaveBeenCalledWith("mp_test", "loc_1", "loc_site_a2", expect.any(String));
  expect(move).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Why?"), "Closer by road");
  await user.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(move).toHaveBeenCalledWith("mp_test", "loc_1", "loc_site_a2", "Closer by road"));
});
