import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { HcmExport as Preview } from "../../api/types";
import { makePlan } from "../../test/fixtures";
import { HcmExport } from "./HcmExport";

const preview: Preview = {
  version: 1,
  sheet: "Boundary List",
  columns: [
    {
      column: "E",
      key: "HCM_ADMIN_CONSOLE_TARGET",
      label: "Household Target",
      measure: "target.households",
      measure_label: "Households",
      plan_total: 980,
      written_total: 920,
      villages_written: 6,
      replaced: 0,
    },
  ],
  measures: { "target.households": "Households", "target.population": "Population" },
  villages_in_plan: 7,
  villages_in_file: 7,
  villages_filled: 6,
  without_code: [{ name: "New Settlement", boundary_code: null, numbers: { "target.households": 60 } }],
  not_in_file: [],
  not_in_plan: [{ name: "Another village", boundary_code: "NXT_C_V1", has_numbers: false }],
  added_together: [],
  refused: [],
};

const file = new File(["synthetic"], "campaign.xlsx");

describe("HcmExport", () => {
  beforeEach(() => {
    vi.spyOn(api, "hcmPreview").mockResolvedValue(preview);
    vi.spyOn(api, "hcmFill").mockResolvedValue("campaign_filled.xlsx");
  });

  it("waits for the final plan", () => {
    render(<HcmExport plan={makePlan({ status: "issue_review" })} />);
    expect(screen.getByText("After the plan is final")).toBeInTheDocument();
    expect(screen.queryByLabelText("HCM campaign file")).toBeNull();
  });

  it("previews what goes where and what is left out", async () => {
    render(<HcmExport plan={makePlan({ status: "final" })} />);
    await userEvent.upload(screen.getByLabelText("HCM campaign file"), file);

    expect(api.hcmPreview).toHaveBeenCalledWith("mp_test", file, {});
    expect(await screen.findByText(/6 of 7 villages in the plan/)).toBeInTheDocument();
    expect(screen.getByText("980")).toBeInTheDocument();
    expect(screen.getByText("920")).toBeInTheDocument();
    expect(screen.getByText("New Settlement")).toBeInTheDocument();
    expect(screen.getByText(/1 village of the file is not in this plan/)).toBeInTheDocument();
  });

  it("asks again with the column the user chose, then fills the file", async () => {
    render(<HcmExport plan={makePlan({ status: "final" })} />);
    await userEvent.upload(screen.getByLabelText("HCM campaign file"), file);
    await userEvent.selectOptions(await screen.findByRole("combobox"), "target.population");
    expect(api.hcmPreview).toHaveBeenLastCalledWith("mp_test", file, { HCM_ADMIN_CONSOLE_TARGET: "target.population" });

    await userEvent.click(screen.getByRole("button", { name: "Download the filled file" }));
    expect(api.hcmFill).toHaveBeenCalledWith("mp_test", file, { HCM_ADMIN_CONSOLE_TARGET: "target.population" });
    expect(await screen.findByText(/Saved campaign_filled.xlsx/)).toBeInTheDocument();
  });
});
