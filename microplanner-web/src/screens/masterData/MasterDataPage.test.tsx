import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { makeMasterData } from "../../test/fixtures";
import { MasterDataPage } from "./MasterDataPage";
import { MasterDataView } from "./MasterDataView";

afterEach(() => vi.restoreAllMocks());

it("shows the standard figures grouped, with their version, note and the roads of each vehicle", async () => {
  vi.spyOn(api, "masterDataList").mockResolvedValue([makeMasterData()]);
  render(<MasterDataPage />);
  expect(await screen.findByText("Version 1")).toBeInTheDocument();
  expect(screen.getByText(/every new plan starts from/)).toBeInTheDocument();
  const vehicles = screen.getByText("Vehicles").parentElement as HTMLElement;
  const truck = within(vehicles).getByText("Truck (6 t)").closest("tr") as HTMLElement;
  expect(within(truck).getByText("paved road, dirt road")).toBeInTheDocument();
  const canoe = within(vehicles).getByText("Canoe").closest("tr") as HTMLElement;
  expect(within(canoe).getByText("waterways only")).toBeInTheDocument();
  expect(screen.getByText("$1,250")).toBeInTheDocument(); // a net, in the currency
  expect(screen.getByText("How a village gets its area type")).toBeInTheDocument();
  expect(screen.queryByText("Workers per 100 households a day")).not.toBeInTheDocument();
});

it("says households per team day as workers per 100 households inside a plan", () => {
  render(<MasterDataView data={makeMasterData()} agentsPerTeam={2} />);
  const urban = screen.getAllByText("Urban")[0]?.closest("tr") as HTMLElement; // the first: workforce
  expect(within(urban).getByText("≈ 2.2")).toBeInTheDocument(); // 2 workers for 90 households
});
