import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { campaign, countryName, day } from "../../../tests/features/calendar-view/fixtures";

jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../telemetry/events").EVENTS,
}));
jest.mock("./useCalendarData", () => ({ useCampaignAreas: jest.fn() }));
// The DIGIT Button as the tests' stand-in draws it, watched so a test can read the props the panel gives it.
jest.mock("@egovernments/digit-ui-components", () => {
  const digit = jest.requireActual("@egovernments/digit-ui-components");
  return { ...digit, Button: jest.fn(digit.Button) };
});
const { Button } = require("@egovernments/digit-ui-components");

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
  it("opens HCM campaigns at HCM Console's home, exactly as configured, and others at their plan link", () => {
    expect(openLink(campaign({ campaignNumber: "CMP 1" }))).toBe("https://console.example.org/workbench-ui");
    // No campaign page, no tenant: the link does not depend on the campaign number.
    expect(openLink(campaign({ campaignNumber: null }))).toBe("https://console.example.org/workbench-ui");
    expect(openLink(campaign({ source: "dhis2", planUrl: "https://plan.example.org" }))).toBe("https://plan.example.org");
    expect(openLink(campaign({ source: "paper" }))).toBeNull();
  });

  it("has no HCM link when the console address is not set", () => {
    window.globalConfigs = { getConfig: () => undefined };
    expect(openLink(campaign())).toBeNull();
  });
});

describe("DetailsPanel", () => {
  it("leads with the campaign type and lists who runs it, when and its boundaries, without the platform", () => {
    const { dialog } = renderPanel();
    expect(within(dialog).getByRole("heading", { level: 2, name: "nOPV2" })).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { level: 3, name: "SHCC_ABOUT_CAMPAIGN" })).toBeInTheDocument();
    const rows = Object.fromEntries(within(dialog).getAllByRole("term").map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
    expect(Object.keys(rows)).toEqual(["SHCC_RUN_BY", "SHCC_DATES", "SHCC_BOUNDARIES"]);
    expect(rows.SHCC_RUN_BY).toContain("Org A");
    expect(rows.SHCC_DATES).toMatch(/Feb/);
    expect(dialog).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(within(dialog).getByText("SHCC_OPEN_IN").closest("a")).toHaveAttribute("target", "_blank");
  });

  it("does not offer Add to my calendar once the campaign is over", () => {
    const rounds = [{ s: day("2027-01-01"), e: day("2027-01-04") }];
    const { dialog } = renderPanel(campaign({ rounds }));
    expect(dialog).toHaveTextContent("SHCC_STATUS_COMPLETED");
    expect(within(dialog).queryByText("SHCC_ADD_TO_CALENDAR")).not.toBeInTheDocument();
    expect(within(dialog).getByText("SHCC_FOLLOW")).toBeInTheDocument();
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

  it("says while boundaries load, then lists them and offers them as a CSV file", () => {
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    const { dialog, rerender, onToast } = renderPanel(campaign(), { areas: [], isLoading: true });
    expect(dialog).toHaveTextContent("SHCC_LOADING");
    useCampaignAreas.mockReturnValue({ areas: ["Kano", "Kaduna"], isLoading: false });
    rerender(<DetailsPanel c={campaign()} today={today} countryName={countryName} closeRef={createRef()} onClose={jest.fn()} onToast={onToast} />);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /SHCC_VIEW_ALL_BOUNDARIES/ }));
    // Seen first; the file only when asked for.
    expect(within(screen.getByRole("list", { name: "SHCC_BOUNDARIES" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Kano", "Kaduna"]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /SHCC_DOWNLOAD_BOUNDARIES/ }));
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(onToast).toHaveBeenCalledWith("SHCC_BOUNDARIES_DONE");
  });

  it("names the places of the campaign, under their state", () => {
    const { dialog } = renderPanel(campaign(), { areas: ["nigeria/kano/dala", "nigeria/kano/gwale"], isLoading: false });
    expect(within(dialog).getByText("Dala, Gwale")).toHaveTextContent("Kano: Dala, Gwale");
    expect(within(dialog).getByRole("button", { name: /SHCC_VIEW_ALL_BOUNDARIES/ })).toBeInTheDocument();
  });

  it("counts the boundaries when only the number is known, or says there are none", () => {
    const { dialog, unmount } = renderPanel(campaign({ areaCount: 6 }));
    expect(dialog).toHaveTextContent("SHCC_N_AREAS_MANY");
    unmount();
    expect(renderPanel().dialog).toHaveTextContent("SHCC_NO_BOUNDARIES");
  });

  it("hides Follow until there is a place to follow", () => {
    const { dialog } = renderPanel(campaign({ countryKey: "" }));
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
    expect(items.map((li) => li.className)).toEqual(["is-done", "is-live", ""]);
    expect(items[0]).toHaveTextContent("SHCC_STATUS_COMPLETED");
    expect(items[1]).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(items[2]).toHaveTextContent("SHCC_IN_N_DAYS_CAP_MANY");
  });

  it("shows an HCM Console campaign's cycles and says only their dates are shared", () => {
    const rounds = [
      { s: day("2027-01-10"), e: day("2027-01-12") },
      { s: day("2027-02-01"), e: day("2027-02-05") },
    ];
    const { dialog } = renderPanel(campaign({ rounds }));
    const section = within(dialog).getByRole("region", { name: "SHCC_INSIDE_TITLE" });
    expect(section).toHaveTextContent("SHCC_INSIDE_FROM_SOURCE");
    const items = within(section).getAllByRole("listitem");
    expect(items.map((li) => li.className)).toEqual(["is-done", "is-live"]);
    expect(items[0]).toHaveTextContent("SHCC_CYCLE_N");
    expect(items[1]).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(section).toHaveTextContent("SHCC_INSIDE_ONLY_DATES");
  });

  it("calls a one-cycle HCM Console campaign 'Campaign'", () => {
    const { dialog } = renderPanel();
    const section = within(dialog).getByRole("region", { name: "SHCC_INSIDE_TITLE" });
    expect(within(section).getByRole("listitem")).toHaveTextContent("SHCC_INSIDE_CAMPAIGN");
  });

  it("says a non-digital campaign's team has not told what happens yet, inventing nothing", () => {
    const { dialog } = renderPanel(campaign({ source: "paper", sourceSystem: "MANUAL" }));
    const section = within(dialog).getByRole("region", { name: "SHCC_INSIDE_TITLE" });
    expect(section).toHaveTextContent("SHCC_INSIDE_FROM_TEAM");
    expect(section).toHaveTextContent("SHCC_INSIDE_NOT_TOLD");
    expect(within(section).queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("leaves out what happens during the campaign for other systems when nothing was reported", () => {
    const { dialog } = renderPanel(campaign({ source: "dhis2", sourceSystem: "DHIS2" }));
    expect(within(dialog).queryByText("SHCC_INSIDE_TITLE")).not.toBeInTheDocument();
  });

  it("opens the Add to my calendar menu below its button, so it never covers the title", () => {
    renderPanel();
    const menu = Button.mock.calls.map(([props]) => props).find((p) => p.type === "actionButton");
    expect(menu).toEqual(expect.objectContaining({ label: "SHCC_ADD_TO_CALENDAR", showBottom: true }));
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
    expect(subscribe).toHaveBeenCalledWith("someone@example.org", "nigeria");
    expect(onToast).toHaveBeenCalledWith("SHCC_FOLLOW_EMAIL_OFF", "warning");
    expect(track).toHaveBeenCalledWith(EVENTS.SUBSCRIPTION_CREATED, { scope: "area" });
    expect(JSON.stringify(track.mock.calls)).not.toContain("someone@example.org");
    expect(within(dialog).getByText("SHCC_FOLLOWING")).toBeInTheDocument();
    // Only the place is remembered in this browser, never the email address.
    expect(window.localStorage.getItem("shcc-following")).toBe(JSON.stringify(["Nigeria"]));
    expect(JSON.stringify(window.localStorage)).not.toContain("someone@example.org");
  });

  it("shows Following for a place this browser followed, and pressing it forgets it and says how to stop the emails", () => {
    window.localStorage.setItem("shcc-following", JSON.stringify(["Nigeria"]));
    const { dialog, onToast } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOWING"));
    expect(onToast).toHaveBeenCalledWith("SHCC_FOLLOW_STOPPED", "info");
    expect(within(dialog).getByText("SHCC_FOLLOW")).toBeInTheDocument();
    expect(window.localStorage.getItem("shcc-following")).toBe("[]");
  });
});

describe("DetailsPanel follow and calendar file", () => {
  afterEach(() => window.localStorage.clear());

  it("checks the email address, and says when the service fails", async () => {
    const subscribe = jest.spyOn(calendarApi, "subscribeToArea").mockRejectedValue({ status: 404 });
    const { dialog } = renderPanel();
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    const input = within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL");
    // DIGIT's TextInput and Buttons: Follow sends the form, Cancel is the secondary one.
    const form = within(input.closest("form"));
    expect(input).toHaveAttribute("name", "email");
    expect(form.getByRole("button", { name: "SHCC_FOLLOW" })).toHaveAttribute("type", "submit");
    expect(form.getByRole("button", { name: "SHCC_FOLLOW" })).toHaveAttribute("data-variation", "primary");
    expect(form.getByRole("button", { name: "SHCC_CANCEL" })).toHaveAttribute("data-variation", "secondary");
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

  it("follows a country by the name the service knows, not the one on the map", async () => {
    const subscribe = jest.spyOn(calendarApi, "subscribeToArea").mockResolvedValue({});
    const { dialog } = renderPanel(campaign({ countryKey: "democratic republic of the congo" }));
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    const input = within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL");
    fireEvent.change(input, { target: { value: "a@b.org" } });
    await act(async () => {
      fireEvent.submit(input.closest("form"));
    });
    expect(subscribe).toHaveBeenCalledWith("a@b.org", "democratic republic of the congo");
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
