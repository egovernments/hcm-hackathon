import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Comparison, Dataset, WithoutPastData } from "../../api/types";
import { OutsideData } from "./OutsideData";

function makeDataset(overrides: Partial<Dataset> = {}): Dataset {
  return {
    id: "ds_1",
    source: "hcm_golden_set",
    label: "Campaign 2025",
    data_year: 2025,
    record_count: 120,
    skipped: {},
    licence: null,
    sha256: "0".repeat(64),
    loaded_by: "engine",
    loaded_at: "2026-12-23T09:30:00Z",
    ...overrides,
  };
}

function makeComparison(overrides: Partial<Comparison> = {}): Comparison {
  return {
    source: "hcm_golden_set",
    data_year: 2025,
    boundary_code: "TST_A_V1",
    boundary_name: "Kalgoa 1",
    location_id: "loc_1",
    location_name: "Kalgoa 1",
    field: "target.households",
    plan_value: 40,
    value: 40,
    gap_percent: 2,
    method: "sum",
    detail: {},
    ...overrides,
  };
}

const noPast: WithoutPastData[] = [
  { location_id: "loc_7", name: "Kalgoa 7", health_area: "HA Alpha", boundary_code: "TST_A_V7", population: 310 },
  { location_id: "loc_8", name: "Kalgoa 8", health_area: "HA Beta", boundary_code: null, population: null },
];

function mockApi(
  datasets: Dataset[],
  comparison: Comparison[] = [],
  withoutPast: Promise<WithoutPastData[]> = Promise.resolve([]),
) {
  vi.spyOn(api, "datasets").mockResolvedValue(datasets);
  vi.spyOn(api, "allComparison").mockResolvedValue(comparison);
  vi.spyOn(api, "withoutPastData").mockReturnValue(withoutPast);
}

function renderPanel(editable = true) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  render(<OutsideData planId="mp_test" editable={editable} version={1} gapLimit={15} onChanged={onChanged} />);
  return onChanged;
}

describe("OutsideData", () => {
  it("marks HCM's own households as loaded automatically, with nothing to take out", async () => {
    mockApi([makeDataset()], [makeComparison()]);
    renderPanel();
    expect(await screen.findByText("From HCM, loaded automatically")).toBeInTheDocument();
    expect(screen.getByText("Campaign 2025")).toBeInTheDocument();
    expect(screen.getByText("The plan agrees with the outside data.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take them out" })).toBeNull();
    expect(api.datasets).toHaveBeenCalledWith("mp_test");
  });

  it("shows a file of one's own with a way to take it out", async () => {
    mockApi([makeDataset({ loaded_by: "u_test", label: "Own count 2025" })]);
    renderPanel();
    expect(await screen.findByText("Own count 2025")).toBeInTheDocument();
    expect(screen.queryByText("From HCM, loaded automatically")).toBeNull();
    expect(screen.getByRole("button", { name: "Take them out" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load the households again" })).toBeInTheDocument();
  });

  it("says where the data comes from before any is loaded", async () => {
    mockApi([]);
    renderPanel();
    expect(
      await screen.findByText("Last campaign's households and the outlines come from HCM when you build the plan."),
    ).toBeInTheDocument();
  });

  it("hides the upload buttons until the user asks for their own file", async () => {
    mockApi([makeDataset()]);
    renderPanel();
    await screen.findByText("From HCM, loaded automatically");
    expect(screen.queryByRole("button", { name: "Load the households again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load village outlines" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Use my own file instead" }));
    expect(screen.getByRole("button", { name: "Load the households again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load village outlines" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take them out" })).toBeNull();
  });

  it("offers no upload when the plan can't be changed", async () => {
    mockApi([makeDataset()]);
    renderPanel(false);
    await screen.findByText("From HCM, loaded automatically");
    expect(screen.queryByRole("button", { name: "Use my own file instead" })).toBeNull();
  });

  it("lists the villages without past data", async () => {
    mockApi([makeDataset()], [], Promise.resolve(noPast));
    renderPanel();
    expect(await screen.findByText("2 villages have no past data")).toBeInTheDocument();
    expect(screen.queryByText("Kalgoa 7")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show them" }));
    expect(screen.getByText("Kalgoa 7")).toBeInTheDocument();
    expect(screen.getByText("(TST_A_V7)")).toBeInTheDocument();
    expect(screen.getByText("310")).toBeInTheDocument();
    expect(screen.getByText("Kalgoa 8")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("is fine with an older server that has no list of villages without past data", async () => {
    mockApi([makeDataset()], [], Promise.reject(new ApiError(404, "Not Found")));
    renderPanel();
    expect(await screen.findByText("From HCM, loaded automatically")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/no past data/)).toBeNull();
  });

  it("shows any other error", async () => {
    mockApi([makeDataset()], [], Promise.reject(new ApiError(500, "Server trouble")));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Server trouble");
  });

  it("counts the numbers that differ by more than the limit and the places the plan lacks", async () => {
    mockApi(
      [makeDataset()],
      [
        makeComparison({ gap_percent: 40 }),
        makeComparison({ boundary_code: "TST_A_V2", location_id: "loc_2", gap_percent: -20 }),
        makeComparison({ boundary_code: "TST_A_V9", location_id: null, location_name: null, gap_percent: null }),
      ],
    );
    renderPanel();
    expect(await screen.findByText(/1 place the plan does not have/)).toBeInTheDocument();
    expect(screen.getByText(/2 numbers differ by more than 15%/)).toBeInTheDocument();
  });
});
