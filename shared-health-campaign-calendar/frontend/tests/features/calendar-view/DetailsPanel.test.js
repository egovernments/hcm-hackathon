import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { campaign, countryName, day } from "./fixtures";

jest.mock("../../../src/telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../../src/telemetry/events").EVENTS,
}));
jest.mock("../../../src/features/calendar-view/useCalendarData", () => ({ useCampaignAreas: jest.fn() }));

const { track, EVENTS } = require("../../../src/telemetry");
const { useCampaignAreas } = require("../../../src/features/calendar-view/useCalendarData");
const { calendarApi } = require("../../../src/services/calendarApi");
const DetailsPanel = require("../../../src/features/calendar-view/DetailsPanel").default;
const { openLink } = require("../../../src/features/calendar-view/DetailsPanel");

const today = day("2027-02-03");

const renderPanel = (c = campaign(), areas = { areas: [], isLoading: false }) => {
  useCampaignAreas.mockReturnValue(areas);
  const onClose = jest.fn();
  const onToast = jest.fn();
  const utils = render(<DetailsPanel c={c} today={today} countryName={countryName} closeRef={createRef()} onClose={onClose} onToast={onToast} />);
  return { ...utils, onClose, onToast, dialog: screen.getByRole("dialog") };
};

beforeEach(() => {
  track.mockClear();
  window.globalConfigs = { getConfig: (key) => (key === "HCM_CONSOLE_URL" ? "https://console.example.org/workbench-ui" : undefined) };
});
afterEach(() => jest.restoreAllMocks());

describe("openLink", () => {
  it("opens HCM campaigns in HCM Console and others at their plan link", () => {
    expect(openLink(campaign({ campaignNumber: "CMP 1" }))).toBe("https://console.example.org/workbench-ui/employee/campaign/view-details?campaignNumber=CMP%201");
    expect(openLink(campaign({ campaignNumber: null }))).toBeNull();
    expect(openLink(campaign({ source: "dhis2", planUrl: "https://plan.example.org" }))).toBe("https://plan.example.org");
    expect(openLink(campaign({ source: "paper" }))).toBeNull();
  });

  it("has no HCM link when the console address is not set", () => {
    window.globalConfigs = { getConfig: () => undefined };
    expect(openLink(campaign())).toBeNull();
  });
});

describe("DetailsPanel", () => {
  it("shows the campaign's facts, who runs it and its status", () => {
    const { dialog } = renderPanel(campaign({ areaCount: 6 }));
    expect(within(dialog).getByRole("heading", { level: 2, name: "Polio NID" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("nOPV2 · Org A");
    expect(dialog).toHaveTextContent("Nigeria · SHCC_N_AREAS_MANY");
    expect(dialog).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(within(dialog).getByText("SHCC_OPEN_IN").closest("a")).toHaveAttribute("target", "_blank");
  });

  it("lists area names once they load, and says while they load", () => {
    const { dialog, rerender } = renderPanel(campaign(), { areas: [], isLoading: true });
    expect(dialog).toHaveTextContent("Nigeria · SHCC_LOADING");
    useCampaignAreas.mockReturnValue({ areas: ["Kano", "Kaduna"], isLoading: false });
    rerender(<DetailsPanel c={campaign()} today={today} countryName={countryName} closeRef={createRef()} onClose={jest.fn()} onToast={jest.fn()} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Nigeria: Kano, Kaduna");
  });

  it("says when the country is not given", () => {
    const { dialog } = renderPanel(campaign({ countryKey: "" }));
    expect(dialog).toHaveTextContent("SHCC_COUNTRY_NOT_GIVEN");
  });

  it("lists HCM cycles with where each one is, and notes the service gives dates only", () => {
    const rounds = [
      { s: day("2027-01-10"), e: day("2027-01-12") },
      { s: day("2027-02-01"), e: day("2027-02-05") },
      { s: day("2027-03-01"), e: day("2027-03-05") },
    ];
    const { dialog } = renderPanel(campaign({ rounds }));
    const items = within(dialog).getAllByRole("listitem");
    expect(items.map((li) => li.className)).toEqual(["is-done", "is-live", ""]);
    expect(items[0]).toHaveTextContent("SHCC_CYCLE_N");
    expect(items[2]).toHaveTextContent("SHCC_IN_N_DAYS_CAP_MANY");
    expect(dialog).toHaveTextContent("SHCC_INSIDE_DATES_ONLY");
  });

  it("calls a non-HCM campaign's parts rounds", () => {
    const rounds = [
      { s: day("2027-02-01"), e: day("2027-02-02") },
      { s: day("2027-03-01"), e: day("2027-03-02") },
    ];
    const { dialog } = renderPanel(campaign({ source: "dhis2", rounds }));
    expect(within(dialog).getAllByText("SHCC_ROUND_N")).toHaveLength(2);
  });

  it("shows what a non-digital campaign's team reported, or says they have not", () => {
    const reported = [{ what: "House-to-house visits", s: day("2027-02-01"), e: day("2027-02-02") }];
    const { dialog, unmount } = renderPanel(campaign({ source: "paper", reported }));
    expect(dialog).toHaveTextContent("SHCC_INSIDE_FROM_TEAM");
    expect(dialog).toHaveTextContent("House-to-house visits");
    unmount();
    const { dialog: other } = renderPanel(campaign({ source: "paper" }));
    expect(other).toHaveTextContent("SHCC_INSIDE_NOT_TOLD");
  });

  it("closes with the close button", () => {
    const { dialog, onClose } = renderPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "SHCC_CLOSE" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("opens Google Calendar with the campaign and records it", () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    const { dialog } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.click(within(dialog).getByRole("menuitem", { name: /SHCC_GOOGLE_CALENDAR/ }));
    expect(new URL(open.mock.calls[0][0]).searchParams.get("text")).toBe("Polio NID");
    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_LINK_OPENED, { provider: "google", campaign_id: "c1" });
    expect(within(dialog).queryByRole("menu")).not.toBeInTheDocument();
  });

  it("signs up for the campaign's country, says to check email, and records only the scope", async () => {
    const subscribe = jest.spyOn(calendarApi, "subscribeToArea").mockResolvedValue({ emailSwitchedOff: true });
    const { dialog, onToast } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    fireEvent.change(within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL"), { target: { value: "  someone@example.org " } });
    await act(async () => {
      fireEvent.submit(within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL").closest("form"));
    });
    expect(subscribe).toHaveBeenCalledWith("someone@example.org", "Nigeria");
    expect(onToast).toHaveBeenCalledWith("SHCC_FOLLOW_EMAIL_OFF");
    expect(track).toHaveBeenCalledWith(EVENTS.SUBSCRIPTION_CREATED, { scope: "area" });
    expect(JSON.stringify(track.mock.calls)).not.toContain("someone@example.org");
    expect(within(dialog).getByText("SHCC_FOLLOW_CHECK_EMAIL")).toBeInTheDocument();
  });

  it("closes the add-to-calendar menu with Escape without closing the panel", () => {
    const { dialog, onClose } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.keyDown(within(dialog).getByRole("menu"), { key: "Escape" });
    expect(within(dialog).queryByRole("menu")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
