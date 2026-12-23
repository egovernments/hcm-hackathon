import { act, fireEvent, screen } from "@testing-library/react";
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
    importTemplateUrl: () => "/campaign-calendar/v1/campaign/import-template.csv",
  },
}));
jest.mock("../../telemetry", () => ({ track: jest.fn(), EVENTS: { CAMPAIGN_FILE_IMPORTED: "campaign_file_imported" } }));

const onBack = jest.fn();
const open = () => renderAt(<FileImport onBack={onBack} />, { path: "/my/add" });
const csv = (size = 10) => {
  const file = new File(["name"], "campaigns.csv", { type: "text/csv" });
  Object.defineProperty(file, "size", { value: size });
  return file;
};
const pick = (file) => act(async () => fireEvent.change(screen.getByLabelText("SHCC_CS_FILE_INPUT"), { target: { files: file ? [file] : [] } }));

const CHECKED = {
  dryRun: true,
  rows: 3,
  alreadyInCalendar: 1,
  failed: 1,
  results: [
    { row: 2, campaignName: "Polio round", action: "WOULD_ADD", flags: 2 },
    { row: 3, campaignName: "Measles", action: "ALREADY_IN_CALENDAR" },
    { row: 4, action: "FAILED", errors: [{ code: "BAD_DATE", message: "End date is before start date" }, { code: "NO_TYPE" }] },
  ],
};

describe("FileImport", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setToken("tok");
  });

  it("counts the rows that would be added", () => {
    expect(wouldAdd(CHECKED)).toBe(1);
    expect(wouldAdd(null)).toBe(0);
  });

  it("offers the template and asks for a file", () => {
    open();
    expect(screen.getByRole("link", { name: "SHCC_CS_FILE_TEMPLATE" })).toHaveAttribute("href", "/campaign-calendar/v1/campaign/import-template.csv");
    expect(screen.getByText("SHCC_CS_FILE_NONE")).toBeInTheDocument();
    const choose = screen.getByRole("button", { name: "SHCC_CS_FILE_CHOOSE" });
    const clicked = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(choose);
    expect(clicked).toHaveBeenCalled();
    clicked.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_BACK" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("refuses a file over 2 MB without sending it", async () => {
    open();
    await pick(csv(3 * 1024 * 1024));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_FILE_TOO_BIG");
    expect(calendarApi.validateCampaignFile).not.toHaveBeenCalled();
  });

  it("does nothing when no file is picked", async () => {
    open();
    await pick(null);
    expect(calendarApi.validateCampaignFile).not.toHaveBeenCalled();
  });

  it("checks the file, then adds it", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    calendarApi.importCampaignFile.mockResolvedValue({ ...CHECKED, dryRun: false, added: 1, results: [{ ...CHECKED.results[0], action: "ADDED" }, { row: 5, action: "ODD" }] });
    const { queryClient } = open();
    queryClient.setQueryData(MINE_KEY, []);
    const file = csv();
    await pick(file);
    expect(calendarApi.validateCampaignFile).toHaveBeenCalledWith(file, "tok");
    expect(track).toHaveBeenCalledWith("campaign_file_imported", { outcome: "checked" });
    expect(screen.getByText("campaigns.csv")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_CS_FILE_OTHER" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_FILE_SUMMARY")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(screen.getByText("SHCC_CS_ROW_FLAGS")).toBeInTheDocument();
    expect(screen.getByText("End date is before start date")).toBeInTheDocument();
    expect(screen.getByText("NO_TYPE")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_FILE_ADD" })));
    expect(calendarApi.importCampaignFile).toHaveBeenCalledWith(file, "tok");
    expect(track).toHaveBeenCalledWith("campaign_file_imported", { outcome: "added" });
    expect(screen.getByText("SHCC_CS_FILE_DONE_SUMMARY")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_ROW_ADDED")).toBeInTheDocument();
    expect(screen.getAllByText("SHCC_CS_ROW_FAILED")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "SHCC_CS_GO_TO_MINE" })).toHaveAttribute("href", "/my/campaigns");
    expect(queryClient.getQueryState(MINE_KEY).isInvalidated).toBe(true);
  });

  it("empties the file box, so the same file can be chosen again after a correction", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    open();
    const input = screen.getByLabelText("SHCC_CS_FILE_INPUT");
    const setValue = jest.fn();
    Object.defineProperty(input, "value", { configurable: true, get: () => "C:\\fakepath\\campaigns.csv", set: setValue });
    const file = csv();
    await pick(file);
    expect(setValue).toHaveBeenCalledWith("");
    expect(calendarApi.validateCampaignFile).toHaveBeenLastCalledWith(file, "tok");
  });

  it("cannot add a file with nothing new in it", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue({ results: [] });
    open();
    await pick(csv());
    expect(screen.getByRole("button", { name: "SHCC_CS_FILE_ADD" })).toBeDisabled();
  });

  it("shows that it is checking", async () => {
    calendarApi.validateCampaignFile.mockReturnValue(new Promise(() => {}));
    open();
    await pick(csv());
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_CS_FILE_CHECKING");
    expect(screen.getByRole("button", { name: "SHCC_CS_FILE_OTHER" })).toBeDisabled();
  });

  it("says when the file could not be checked", async () => {
    calendarApi.validateCampaignFile.mockRejectedValueOnce(new Error("Not a CSV or Excel file")).mockRejectedValueOnce({});
    open();
    await pick(csv());
    expect(screen.getByRole("alert")).toHaveTextContent("Not a CSV or Excel file");
    await pick(csv());
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_FILE_FAILED");
  });

  it("says when adding failed", async () => {
    calendarApi.validateCampaignFile.mockResolvedValue(CHECKED);
    let fail;
    calendarApi.importCampaignFile.mockReturnValueOnce(new Promise((resolve, reject) => (fail = reject))).mockRejectedValueOnce(new Error("Too many rows"));
    open();
    await pick(csv());
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_FILE_ADD" }));
    });
    expect(screen.getByRole("button", { name: "SHCC_CS_FILE_ADDING" })).toBeDisabled();
    await act(async () => fail({}));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_FILE_FAILED");
    expect(track).toHaveBeenCalledWith("campaign_file_imported", { outcome: "failed" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_FILE_ADD" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Too many rows");
  });
});
