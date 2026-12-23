import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MyCampaignsPage, { editElsewhere, PlatformMark } from "./MyCampaignsPage";
import { useMyCampaigns } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { useCampaigns } from "../calendar-view/useCalendarData";
import { mine, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: {
    getCampaign: jest.fn(),
    getCampaignTypes: jest.fn(),
    listAreas: jest.fn(),
    updateCampaign: jest.fn(),
    deleteCampaign: jest.fn(),
  },
}));
jest.mock("../../components/Assistant", () => ({
  __esModule: true,
  // Shows what Kalenda is given: the place, how many campaigns (or why none) and countries.
  default: ({ place, here, campaigns, countries, notYetKey }) => (
    <p data-testid="kalenda">{[place || "everywhere", here || "-", campaigns ? campaigns.length : notYetKey, countries.length].join(" | ")}</p>
  ),
}));
jest.mock("../calendar-view/useCalendarData", () => ({
  useCampaigns: jest.fn(() => ({ campaigns: [], isLoading: false, isError: false })),
  useCountries: (campaigns) => {
    const resolve = (key) => ({ key, name: `Land of ${key}`, code: key === "kenya" ? "KEN" : null });
    return { resolve, countries: [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))].map(resolve) };
  },
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useMyCampaigns: jest.fn(),
}));

const one = mine({ id: "m1", name: "My round" });
const two = mine({ id: "m 2", name: "Second", countryKey: "", source: "dhis2", sourceSystem: "DHIS2", from: -1, days: 5 });

const stored = {
  Campaign: {
    id: "m1",
    externalId: "ext-1",
    sourceSystem: "MANUAL",
    campaignName: "My round",
    projectType: "Polio",
    campaignType: "POLIO",
    country: "mozambique",
    status: "PLANNED",
    stage: "PLANNED",
    startDate: Date.UTC(2027, 0, 10, 12),
    endDate: Date.UTC(2027, 0, 14, 12),
  },
  areas: ["mozambique", "mozambique/maputo"],
};

const open = ({ my = [one, two], state, profile = {}, ...rest } = {}) => {
  const refetch = jest.fn();
  useMyCampaigns.mockReturnValue({ mine: my, isLoading: false, isError: false, refetch, ...rest });
  const utils = renderAt(<MyCampaignsPage />, { path: "/my/campaigns", state, context: { profile } });
  return { refetch, ...utils };
};

const rowOf = (name) => screen.getByRole("rowheader", { name: new RegExp(name) }).closest("tr");

/** Picks a reason and continues. */
const giveReason = (reason = "SHCC_MY_REASON_CHANGED", go = "SHCC_MY_CONTINUE") => {
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("radio", { name: reason }));
  fireEvent.click(within(dialog).getByRole("button", { name: go }));
};

describe("MyCampaignsPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaign.mockResolvedValue(stored);
    calendarApi.getCampaignTypes.mockResolvedValue({ CampaignTypes: [{ code: "POLIO", name: "Polio vaccination" }] });
    calendarApi.listAreas.mockResolvedValue({ Areas: [] });
  });

  it("lists the partner's campaigns in a table by default", () => {
    open();
    expect(document.title).toBe("SHCC_MY_TITLE · SHCC_APP_TITLE");
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_MY_TITLE" })).toHaveFocus();
    expect(screen.getByText("SHCC_MY_N_CAMPAIGNS_MANY")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /SHCC_MY_AS_LIST/ })).toBeChecked();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "SHCC_MY_COL_CAMPAIGN",
      "SHCC_MY_COL_COUNTRY",
      "SHCC_MY_COL_DATES",
      "SHCC_MY_COL_STATUS",
      "SHCC_MY_COL_ADDED_THROUGH",
      "SHCC_MY_COL_ACTIONS",
    ]);
    const first = rowOf("My round");
    expect(within(first).getByText("Land of mozambique")).toBeInTheDocument();
    expect(within(first).getByText("SHCC_STATUS_PLANNED")).toBeInTheDocument();
    expect(within(first).getByText("SHCC_MY_ADDED_MANUALLY")).toBeInTheDocument();
    const second = rowOf("Second");
    expect(within(second).getByText("SHCC_MY_NO_COUNTRY")).toBeInTheDocument();
    expect(within(second).getByText("SHCC_STATUS_ONGOING")).toBeInTheDocument();
    expect(within(second).getByText("SHCC_SOURCE_NAME_DHIS2")).toBeInTheDocument();
    expect(within(second).getByRole("button", { name: "SHCC_MY_DELETE_FOR" })).toBeInTheDocument();
    expect(within(second).getByRole("button", { name: "SHCC_MY_EDIT_FOR" })).toBeInTheDocument();
  });

  it("shows them as cards", () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: /SHCC_MY_AS_CARDS/ }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent("My round");
    expect(cards[0]).toHaveTextContent("SHCC_MY_ADDED_MANUALLY");
    expect(cards[1]).toHaveTextContent("SHCC_MY_FROM_PLATFORM");
    fireEvent.click(screen.getByRole("radio", { name: /SHCC_MY_AS_LIST/ }));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("opens a campaign's Change Log", () => {
    open();
    fireEvent.click(within(rowOf("Second")).getByRole("button", { name: "SHCC_MY_CHANGE_LOG_FOR" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/changes/m%202");
  });

  it("goes to Add Campaign", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_ADD" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("deletes a campaign after a reason, and says so", async () => {
    calendarApi.deleteCampaign.mockResolvedValue({});
    const { queryClient } = open();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_DELETE_FOR" }));
    expect(screen.getByRole("dialog", { name: "SHCC_MY_WHY_DELETE" })).toBeInTheDocument();
    giveReason("SHCC_MY_REASON_CHANGED", "SHCC_MY_DELETE_CAMPAIGN");
    expect(await screen.findByText("SHCC_MY_DELETED_WHY")).toBeInTheDocument();
    expect(calendarApi.deleteCampaign).toHaveBeenCalledWith({ id: "m1", sourceSystem: "MANUAL" }, "SHCC_MY_REASON_CHANGED", null);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["my-deleted"] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["campaign-history", "m1"] });
  });

  it("deletes without a reason when the partner chose not to answer", async () => {
    calendarApi.deleteCampaign.mockResolvedValue({});
    open();
    fireEvent.click(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_DELETE_FOR" }));
    giveReason("SHCC_MY_REASON_NONE", "SHCC_MY_DELETE_CAMPAIGN");
    expect(await screen.findByText("SHCC_MY_DELETED")).toBeInTheDocument();
    expect(calendarApi.deleteCampaign.mock.calls[0][1]).toBeUndefined();
  });

  it("keeps the dialog open when the delete fails", async () => {
    calendarApi.deleteCampaign.mockRejectedValue(Object.assign(new Error("no"), { status: 500 }));
    open();
    fireEvent.click(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_DELETE_FOR" }));
    giveReason("SHCC_MY_REASON_CHANGED", "SHCC_MY_DELETE_CAMPAIGN");
    expect(await screen.findByText("SHCC_MY_DELETE_FAILED")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CANCEL" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("changes a campaign: a reason, then the form, then a message", async () => {
    calendarApi.updateCampaign.mockResolvedValue({});
    open();
    fireEvent.click(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_EDIT_FOR" }));
    expect(screen.getByRole("dialog", { name: "SHCC_MY_WHY_EDIT" })).toBeInTheDocument();
    giveReason();
    expect(screen.getByRole("dialog", { name: "SHCC_MY_EDIT_TITLE" })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("SHCC_MY_FIELD_NAME"), { target: { value: "My round, again" } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(await screen.findByText("SHCC_MY_SAVED")).toBeInTheDocument();
    expect(calendarApi.updateCampaign).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ext-1", sourceSystem: "MANUAL", campaignName: "My round, again" }),
      "SHCC_MY_REASON_CHANGED",
      null,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows why a change was refused and keeps the form", async () => {
    calendarApi.updateCampaign.mockRejectedValue(Object.assign(new Error("Name already taken"), { status: 400 }));
    open();
    fireEvent.click(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_EDIT_FOR" }));
    giveReason("SHCC_MY_REASON_NONE");
    fireEvent.change(await screen.findByLabelText("SHCC_MY_FIELD_NAME"), { target: { value: "Other" } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(await screen.findByText("Name already taken")).toBeInTheDocument();
    expect(calendarApi.updateCampaign.mock.calls[0][1]).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CANCEL" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("See It on the Calendar opens the campaign's country calendar with the campaign open", () => {
    open({ state: { added: "My round", addedId: "m1" } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_LIVE_SEE" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/country/mozambique");
  });

  it("tells the partner a campaign just added is live, until dismissed", () => {
    jest.useFakeTimers();
    try {
      open({ state: { added: "Fresh round" } });
      expect(screen.getByRole("status")).toHaveTextContent("SHCC_MY_LIVE_TITLE");
      fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_DISMISS" }));
      expect(screen.queryByText("SHCC_MY_LIVE_TITLE")).not.toBeInTheDocument();
      act(() => jest.runOnlyPendingTimers());
    } finally {
      jest.useRealTimers();
    }
  });

  it("waits, then offers to try again when loading fails", () => {
    const { unmount } = open({ my: [], isLoading: true });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_MY_LOADING");
    unmount();
    const { refetch } = open({ my: [], isError: true });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_MY_LOAD_FAILED");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_TRY_AGAIN" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("says so when the partner has added nothing", () => {
    open({ my: [] });
    expect(screen.getByText("SHCC_MY_NONE_YET")).toBeInTheDocument();
    expect(screen.getByText("SHCC_MY_N_CAMPAIGNS_MANY")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "SHCC_MY_SHOW_AS" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "SHCC_MY_ADD" })).toHaveLength(2);
  });

  it("counts one campaign as one", () => {
    open({ my: [one] });
    expect(screen.getByText("SHCC_MY_N_CAMPAIGNS_ONE")).toBeInTheDocument();
  });

  it("sends a campaign from HCM Console there to be changed, in a new tab", () => {
    window.globalConfigs = { getConfig: (key) => (key === "HCM_CONSOLE_URL" ? "https://console.example.org/console" : undefined) };
    const opened = jest.spyOn(window, "open").mockImplementation(() => null);
    const hcm = mine({ id: "h1", name: "From HCM", source: "hcm", sourceSystem: "HCM" });
    open({ my: [one, hcm] });
    const row = rowOf("From HCM");
    expect(within(row).queryByRole("button", { name: "SHCC_MY_EDIT_FOR" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "SHCC_MY_CHANGE_LOG_FOR" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "SHCC_MY_DELETE_FOR" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "SHCC_MY_EDIT_IN_FOR" }));
    expect(opened).toHaveBeenCalledWith("https://console.example.org/console", "_blank", "noopener");
    // Campaigns added on the calendar are changed here.
    expect(within(rowOf("My round")).getByRole("button", { name: "SHCC_MY_EDIT_FOR" })).toBeInTheDocument();
    opened.mockRestore();
    delete window.globalConfigs;
  });

  it("lets Kalenda answer from the calendar's campaigns, about the partner's country", () => {
    useCampaigns.mockReturnValue({ campaigns: [one, mine({ id: "k", countryKey: "kenya" })], isLoading: false, isError: false });
    open({ profile: { country: "KEN" } });
    expect(screen.getByTestId("kalenda")).toHaveTextContent("Kenya | kenya | 2 | 2");
    useCampaigns.mockReturnValue({ campaigns: [], isLoading: false, isError: false });
  });

  it("knows no address for other platforms", () => {
    expect(editElsewhere({ source: "dhis2" })).toBeNull();
    expect(editElsewhere({ source: "paper" })).toBeNull();
  });
});

describe("PlatformMark", () => {
  it("marks platforms with letters and manual campaigns with a pencil", () => {
    const { container } = render(
      <>
        <PlatformMark c={{ source: "hcm" }} />
        <PlatformMark c={{ source: "unknown" }} size={32} />
        <PlatformMark c={{ source: "paper" }} />
      </>,
    );
    const marks = container.querySelectorAll(".my-mark");
    expect(marks[0]).toHaveTextContent("H");
    expect(marks[1]).toHaveTextContent("+");
    expect(marks[1]).toHaveStyle({ width: "32px" });
    expect(marks[2].querySelector("svg")).not.toBeNull();
  });
});
