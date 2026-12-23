import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { PlanMasterData } from "../components/Currency";
import { makeMasterData, makePlan, makeRate } from "../test/fixtures";
import { CheckFigures } from "./CheckFigures";

afterEach(() => vi.restoreAllMocks());

it("saves the figures changed before the first build, then builds", async () => {
  vi.spyOn(api, "rates").mockResolvedValue([
    { ...makeRate("net_cost", 2.1), unit: "money" },
    makeRate("area_norm.urban.households_per_team_day", 90),
  ]);
  const setRate = vi.spyOn(api, "setRate").mockResolvedValue([]);
  const onBuild = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <CheckFigures plan={makePlan()} onBuild={onBuild} building={false} />
    </PlanMasterData.Provider>,
  );
  const net = await screen.findByLabelText("One net, delivered");
  expect(net).toHaveAttribute("placeholder", "$2.10"); // the standard figure, in the plan's currency
  expect(screen.getByRole("button", { name: "Build my first plan" })).toBeInTheDocument();
  await user.type(net, "2.4");
  await user.click(screen.getByRole("button", { name: "Save 1 figure and build my first plan" }));
  await waitFor(() => expect(onBuild).toHaveBeenCalled());
  expect(setRate).toHaveBeenCalledWith(makePlan().id, "net_cost", 2.4, null, "Checked before the first build");
});
