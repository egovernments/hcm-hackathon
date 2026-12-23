import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import FileImport, { wouldAdd } from "./FileImport";
import { setToken } from "./session";
import { MINE_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: {
    validateCampaignFile: jest.fn(),
    importCampaignFile: jest.fn(),
    importTemplateUrl: () => "/template.csv",
  },
}));
jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: { CAMPAIGN_FILE_IMPORTED: "campaign_file_imported" },
}));

const CHECKED = {
  dryRun: true,
  rows: 3,
  added: 0,
  alreadyInCalendar: 1,
  failed: 1,
  results: [
    { row: 2, campaignName: "SMC 2099", action: "WOULD_ADD", flags: 1 },
    { row: 3, campaignName: "Old round", action: "ALREADY_IN_CALENDAR" },
    {
      row: 4,
      action: "FAILED",
      errors: [{ code: "BAD_DATE", message: "The start date is not a date" }],
    },
  ],
};

const onBack = jest.fn();
const open = () =>
  renderAt(<FileImport onBack={onBack} />, { path: "/my/add" });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const alerts = () => screen.queryAllByRole("alert").map((a) => a.textContent);
const choose = (file) =>
  fireEvent.change(screen.getByLabelText("SHCC_AC_FILE_INPUT"), {
    target: { files: [file] },
  });
const csv = (name = "campaigns.csv", size) => {
  const f = new File(["a,b"], name, { type: "text/csv" });
  if (size) Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("wouldAdd", () => {
  it("keeps the rows that would be added", () => {
    expect(wouldAdd(CHECKED).map((r) => r.row)).toEqual([2]);
    expect(wouldAdd(null)).toEqual([]);
  });
});

describe("FileImport", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setToken("tok");
  });

  it("asks for a file, and offers the template", () => {
    open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "SHCC_AC_TITLE_FILE",
    );
    expect(
      screen.getByRole("link", { name: "SHCC_AC_FILE_TEMPLATE" }),
    ).toHaveAttribute("href", "/template.csv");
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FILE"]);
  });

  it("turns away a file that is too big without sending it", () => {
    open();
    choose(csv("big.csv", 3 * 1024 * 1024));
    expect(screen.getByText("SHCC_AC_FILE_FAILED_TITLE. SHCC_AC_FILE_TOO_BIG")).toBeInTheDocument();
    expect(calendarApi.validateCampaignFile).not.toHaveBeenCalled();
  });

  it("checks the file and lists each row", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    open();
    const file = csv();
    choose(file);
    expect(await screen.findByText("SHCC_AC_FILE_FOUND")).toBeInTheDocument();
    expect(calendarApi.validateCampaignFile).toHaveBeenCalledWith(file, "tok");
    const rows = screen.getByRole("region", { name: "SHCC_AC_FILE_ROWS" });
    expect(within(rows).getByText("SMC 2099")).toBeInTheDocument();
    expect(
      within(rows).getByText("The start date is not a date"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "SHCC_AC_FILE_OTHER" }),
    ).toBeInTheDocument();
  });

  it("says when nothing in the file can be added", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue({
      ...CHECKED,
      results: CHECKED.results.slice(1),
    });
    open();
    choose(csv());
    await screen.findByText("SHCC_AC_FILE_FOUND");
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FILE_NOTHING"]);
    expect(calendarApi.importCampaignFile).not.toHaveBeenCalled();
  });

  it("publishes the rows that can be added and goes to My Campaigns", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    calendarApi.importCampaignFile.mockResolvedValue({
      results: [
        { row: 2, campaignName: "SMC 2099", action: "ADDED", campaignId: "c9" },
      ],
    });
    const { queryClient } = open();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    choose(csv());
    await screen.findByText("SHCC_AC_FILE_FOUND");
    click("SHCC_AC_PUBLISH");
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns"),
    );
    expect(track).toHaveBeenCalledWith("campaign_file_imported", {
      outcome: "added",
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: MINE_KEY });
  });

  it("shows why the file could not be read", async () => {
    calendarApi.validateCampaignFile.mockRejectedValue(
      Object.assign(new Error("Unknown column"), { status: 400 }),
    );
    open();
    choose(csv());
    expect(await screen.findByText("SHCC_AC_FILE_FAILED_TITLE. Unknown column")).toBeInTheDocument();
  });

  it("goes back to the start", () => {
    open();
    click("SHCC_AC_BACK");
    expect(onBack).toHaveBeenCalled();
  });

  it("empties the file box, so the same file can be chosen again after a correction", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    open();
    const input = screen.getByLabelText("SHCC_AC_FILE_INPUT");
    const setValue = jest.fn();
    Object.defineProperty(input, "value", { configurable: true, get: () => "C:\\fakepath\\campaigns.csv", set: setValue });
    const file = csv();
    choose(file);
    expect(await screen.findByText("SHCC_AC_FILE_FOUND")).toBeInTheDocument();
    expect(setValue).toHaveBeenCalledWith("");
    expect(calendarApi.validateCampaignFile).toHaveBeenLastCalledWith(file, "tok");
  });
});
