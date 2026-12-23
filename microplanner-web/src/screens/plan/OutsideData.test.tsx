import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Dataset } from "../../api/types";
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

function mockApi(datasets: Dataset[]) {
  vi.spyOn(api, "datasets").mockResolvedValue(datasets);
}

function renderPanel(editable = true) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  render(<OutsideData planId="mp_test" editable={editable} version={1} onChanged={onChanged} />);
  return onChanged;
}

describe("OutsideData", () => {
  it("marks HCM's own households as loaded automatically, with nothing to take out", async () => {
    mockApi([makeDataset()]);
    renderPanel();
    expect(await screen.findByText("From HCM, loaded automatically")).toBeInTheDocument();
    expect(screen.getByText("Campaign 2025")).toBeInTheDocument();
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

  it("shows an error of the server", async () => {
    vi.spyOn(api, "datasets").mockRejectedValue(new ApiError(500, "Server trouble"));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Server trouble");
  });
});
