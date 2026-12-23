import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { campaign, countryName, day } from "../../../tests/features/calendar-view/fixtures";

jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../telemetry/events").EVENTS,
}));
jest.mock("./useCalendarData", () => ({ useCampaignAreas: jest.fn() }));

const { track, EVENTS } = require("../../telemetry");
const { useCampaignAreas } = require("./useCalendarData");
const { calendarApi } = require("../../services/calendarApi");
const DetailsPanel = require("./DetailsPanel").default;
const { openLink } = require("./DetailsPanel");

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
  it("leads with the campaign type and lists who runs it, when and where", () => {
    const { dialog } = renderPanel();
    expect(within(dialog).getByRole("heading", { level: 2, name: "nOPV2" })).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { level: 3, name: "SHCC_ABOUT_CAMPAIGN" })).toBeInTheDocument();
    const rows = Object.fromEntries(within(dialog).getAllByRole("term").map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
    expect(rows.SHCC_CAMPAIGN_NAME).toBe("Polio NID");
    expect(rows.SHCC_RUN_BY).toContain("Org A");
    expect(rows.SHCC_COUNTRY).toBe("Nigeria");
    expect(rows.SHCC_DATES).toMatch(/Feb/);
    expect(dialog).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(within(dialog).getByText("SHCC_OPEN_IN").closest("a")).toHaveAttribute("target", "_blank");
  });

  it("does not repeat the name when it is the title, and counts the rounds", () => {
    const rounds = [
      { s: day("2027-02-01"), e: day("2027-02-02") },
      { s: day("2027-03-01"), e: day("2027-03-02") },
    ];
    const { dialog } = renderPanel(campaign({ intervention: "", rounds }));
    expect(within(dialog).getByRole("heading", { level: 2, name: "Polio NID" })).toBeInTheDocument();
    expect(within(dialog).queryByText("SHCC_CAMPAIGN_NAME")).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent("SHCC_N_ROUNDS_MANY");
  });

  it("says while boundaries load, then offers them as a CSV file", () => {
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    const { dialog, rerender, onToast } = renderPanel(campaign(), { areas: [], isLoading: true });
    expect(dialog).toHaveTextContent("SHCC_LOADING");
    useCampaignAreas.mockReturnValue({ areas: ["Kano", "Kaduna"], isLoading: false });
    rerender(<DetailsPanel c={campaign()} today={today} countryName={countryName} closeRef={createRef()} onClose={jest.fn()} onToast={onToast} />);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /SHCC_VIEW_ALL_BOUNDARIES_MANY/ }));
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(onToast).toHaveBeenCalledWith("SHCC_BOUNDARIES_DONE_MANY");
  });

  it("counts the boundaries when only the number is known, or says there are none", () => {
    const { dialog, unmount } = renderPanel(campaign({ areaCount: 6 }));
    expect(dialog).toHaveTextContent("SHCC_N_AREAS_MANY");
    unmount();
    expect(renderPanel().dialog).toHaveTextContent("SHCC_NO_BOUNDARIES");
  });

  it("says when the country is not given, and hides Follow until there is a place to follow", () => {
    const { dialog } = renderPanel(campaign({ countryKey: "" }));
    expect(dialog).toHaveTextContent("SHCC_COUNTRY_NOT_GIVEN");
    expect(within(dialog).queryByText("SHCC_FOLLOW")).not.toBeInTheDocument();
  });

  it("follows the first boundary when the campaign has no country", () => {
    const { dialog } = renderPanel(campaign({ countryKey: "" }), { areas: ["Kano"], isLoading: false });
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    expect(within(dialog).getByText("SHCC_FOLLOW_HELP")).toBeInTheDocument();
  });

  it("shows what the campaign team reported, each step marked done, ongoing or coming", () => {
    const reported = [
      { what: "Training", s: day("2027-01-10"), e: day("2027-01-12") },
      { what: "House-to-house visits", s: day("2027-02-01"), e: day("2027-02-05") },
      { what: "Mop-up", s: day("2027-03-01"), e: day("2027-03-05") },
    ];
    const { dialog } = renderPanel(campaign({ reported }));
    expect(dialog).toHaveTextContent("SHCC_INSIDE_FROM_TEAM");
    const items = within(dialog).getAllByRole("listitem");
    expect(items.map((li) => li.className)).toEqual(["completed", "inprogress", "upcoming"]);
    expect(items[0]).toHaveTextContent("SHCC_TONE_DONE");
    expect(items[1]).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(items[2]).toHaveTextContent("SHCC_IN_N_DAYS_CAP_MANY");
  });

  it("leaves out what happens during the campaign when nothing was reported", () => {
    const { dialog } = renderPanel();
    expect(within(dialog).queryByText("SHCC_INSIDE_TITLE")).not.toBeInTheDocument();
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
    fireEvent.click(within(dialog).getByRole("option", { name: /SHCC_GOOGLE_CALENDAR/ }));
    expect(new URL(open.mock.calls[0][0]).searchParams.get("text")).toBe("nOPV2");
    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_LINK_OPENED, { provider: "google", campaign_id: "c1" });
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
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

});

describe("DetailsPanel follow and calendar file", () => {
  it("checks the email address, and says when the service fails", async () => {
    const subscribe = jest.spyOn(calendarApi, "subscribeToArea").mockRejectedValue({ status: 404 });
    const { dialog } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    const input = within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL");
    fireEvent.change(input, { target: { value: "not-an-email" } });
    fireEvent.submit(input.closest("form"));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("SHCC_FOLLOW_EMAIL_INVALID");
    expect(subscribe).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "a@b.org" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(input.closest("form"));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("SHCC_FOLLOW_AREA_UNKNOWN");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(within(dialog).queryByLabelText("SHCC_FOLLOW_EMAIL")).not.toBeInTheDocument();
  });

  it("saves a calendar file with every round and opens Outlook", () => {
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    const rounds = [
      { s: day("2027-02-01"), e: day("2027-02-02") },
      { s: day("2027-03-01"), e: day("2027-03-02") },
    ];
    const { dialog, onToast } = renderPanel(campaign({ rounds }));
    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    expect(dialog).toHaveTextContent("SHCC_ADD_ONE_ROUND_NOTE");
    fireEvent.click(within(dialog).getByRole("option", { name: /SHCC_ICS_ALL_ROUNDS/ }));
    expect(onToast).toHaveBeenCalledWith("SHCC_ICS_DONE");
    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_FILE_DOWNLOADED, { campaign_id: "c1", scope: "campaign" });
    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.click(within(dialog).getByRole("option", { name: /SHCC_OUTLOOK/ }));
    expect(open.mock.calls[0][0]).toContain("outlook");
    // Choosing closes the menu; a click outside closing it is DIGIT Button's own behaviour.
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
  });
});
