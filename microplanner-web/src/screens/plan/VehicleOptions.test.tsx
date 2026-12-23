import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makeVehicleOptions } from "../../test/fixtures";
import { VehicleOptions } from "./VehicleOptions";

afterEach(() => vi.restoreAllMocks());

const withFigures = (ui: ReactNode) => <PlanMasterData.Provider value={makeMasterData()}>{ui}</PlanMasterData.Provider>;

it("lists every vehicle with trips and cost; one the road does not allow is greyed with the reason", async () => {
  vi.spyOn(api, "vehicleOptions").mockResolvedValue(makeVehicleOptions());
  render(withFigures(<VehicleOptions planId="mp_test" siteId="loc_site_a1" />));
  const table = await screen.findByRole("table", { name: "Vehicle options" });
  const tricycle = within(table).getByText("Tricycle").closest("tr") as HTMLElement;
  expect(within(tricycle).getByText("19,500 XAF")).toBeInTheDocument();
  expect(within(tricycle).getByText("Cheapest")).toBeInTheDocument();
  const canoe = within(table).getByText("Canoe").closest("tr") as HTMLElement;
  expect(canoe).toHaveClass("not-allowed");
  expect(within(canoe).getByText("not on a dirt road")).toBeInTheDocument();
  expect(within(table).getByText("(now)")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use this" })).not.toBeInTheDocument(); // only to read
});

it("shows what a vehicle would change before it is chosen with a reason", async () => {
  vi.spyOn(api, "vehicleOptions").mockResolvedValue(makeVehicleOptions());
  const preview = vi.fn().mockResolvedValue([
    { field: "trips", label: "Transport trips", unit: "trips", before: 11, after: 1 },
    { field: "transport_cost", label: "Transport cost", unit: "money", before: 107_250, after: 19_500 },
  ]);
  const confirm = vi.fn().mockResolvedValue(true);
  const user = userEvent.setup();
  render(withFigures(<VehicleOptions planId="mp_test" siteId="loc_site_a1" choice={{ preview, confirm }} />));
  const tricycle = (await screen.findByText("Tricycle")).closest("tr") as HTMLElement;
  await user.click(within(tricycle).getByRole("button", { name: "Use this" }));
  const note = await screen.findByRole("status", { name: "What this would change" });
  expect(await within(note).findByText(/Transport cost: −87,750 XAF/)).toBeInTheDocument();
  expect(within(note).getByText("Transport trips: 11 → 1")).toBeInTheDocument();
  expect(preview).toHaveBeenCalledWith("tricycle");
  expect(confirm).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Why?"), "The district has a tricycle");
  await user.click(screen.getByRole("button", { name: "Use tricycle" }));
  expect(confirm).toHaveBeenCalledWith("tricycle", "The district has a tricycle");
});
