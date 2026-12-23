import { act, fireEvent, screen, within } from "@testing-library/react";
import MyCampaignsPage from "./MyCampaignsPage";
import { useMyCampaigns } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { mine, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { getCampaignHistory: jest.fn() } }));
jest.mock("../calendar-view/useCalendarData", () => ({
  useWorld: () => ({ resolve: (key) => ({ name: `Land of ${key}` }) }),
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useMyCampaigns: jest.fn(),
}));

const one = mine({ id: "m1", name: "My round" });
const two = mine({ id: "m 2", name: "Second", countryKey: "", intervention: "", areaCount: undefined, organisation: "" });

const open = ({ my = [one, two], state, ...rest } = {}) => {
  const refetch = jest.fn();
  useMyCampaigns.mockReturnValue({ mine: my, isLoading: false, isError: false, refetch, ...rest });
  renderAt(<MyCampaignsPage />, { path: "/my/campaigns", state });
  return refetch;
};

describe("MyCampaignsPage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("lists the partner's campaigns as cards", () => {
    open();
    expect(document.title).toBe("SHCC_CS_NAV_MY_CAMPAIGNS · SHCC_APP_TITLE");
    expect(screen.getByText("SHCC_CS_N_CAMPAIGNS_MANY")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Polio vaccination/ })).toHaveTextContent("Land of mozambique");
    expect(screen.getByRole("button", { name: /Second/ })).toHaveTextContent("SHCC_CS_NO_COUNTRY");
    expect(screen.getByRole("radio", { name: "SHCC_CS_AS_CARDS" })).toBeChecked();
  });

  it("lists them as a table", () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: "SHCC_CS_AS_TABLE" }));
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText("Land of mozambique")).toBeInTheDocument();
    fireEvent.click(within(rows[2]).getByRole("button", { name: /SHCC_CS_VIEW_DETAILS/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Second");
  });

  it("shows a campaign's details and its history in a panel", async () => {
    calendarApi.getCampaignHistory.mockResolvedValue({ History: [{ kind: "CAMPAIGN", action: "CREATED", time: Date.now() }] });
    open();
    const card = screen.getByRole("button", { name: /Polio vaccination/ });
    fireEvent.click(card);
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByRole("heading")).toHaveTextContent("Polio vaccination");
    expect(within(panel).getByText("Helping Hands")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "SHCC_CS_OPEN_ON_CALENDAR" })).toHaveAttribute("href", "/campaigns/m1");
    expect(calendarApi.getCampaignHistory).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole("tab", { name: "SHCC_CS_TAB_HISTORY" }));
    expect(within(panel).getByRole("status")).toHaveTextContent("SHCC_CS_LOADING");
    expect(await within(panel).findByText("SHCC_CS_HISTORY_CREATED")).toBeInTheDocument();
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("m1", 50);

    fireEvent.click(within(panel).getByRole("button", { name: "SHCC_CLOSE" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(card).toHaveFocus();
  });

  it("closes the panel with Escape or a click outside", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /Second/ }));
    expect(within(screen.getByRole("dialog")).getAllByText("—").length).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Second/ }));
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.mouseDown(document.querySelector(".cs-scrim"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when the history cannot load, or is empty", async () => {
    calendarApi.getCampaignHistory.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
    open();
    fireEvent.click(screen.getByRole("button", { name: /Polio vaccination/ }));
    fireEvent.click(screen.getByRole("tab", { name: "SHCC_CS_TAB_HISTORY" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("SHCC_CS_HISTORY_FAILED");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE" }));
    fireEvent.click(screen.getByRole("button", { name: /Second/ }));
    fireEvent.click(screen.getByRole("tab", { name: "SHCC_CS_TAB_HISTORY" }));
    expect(await screen.findByText("SHCC_CS_HISTORY_NONE")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "SHCC_CS_TAB_DETAILS" }));
    expect(screen.getByRole("tab", { name: "SHCC_CS_TAB_DETAILS" })).toHaveAttribute("aria-selected", "true");
  });

  it("thanks the partner for a campaign just added", () => {
    open({ state: { added: "My round" } });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ADDED_BANNER");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_DISMISS" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits, then offers to try again when loading fails", () => {
    useMyCampaigns.mockReturnValue({ mine: [], isLoading: true });
    const { unmount } = renderAt(<MyCampaignsPage />, { path: "/my/campaigns" });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_CS_LOADING");
    unmount();
    const refetch = open({ my: [], isError: true });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_MINE_FAILED");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_TRY_AGAIN" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("says so when the partner has added nothing", () => {
    open({ my: [] });
    expect(screen.getByText("SHCC_CS_NO_CAMPAIGNS_YET")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    act(() => {
      fireEvent.click(screen.getAllByRole("button", { name: "SHCC_CS_ADD_CAMPAIGN" })[1]);
    });
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });
});
