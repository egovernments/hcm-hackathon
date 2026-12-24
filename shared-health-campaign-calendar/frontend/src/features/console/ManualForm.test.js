import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import ManualForm from "./ManualForm";
import { todayIso } from "./addCampaign";
import { loadDraft } from "./draftStore";
import { setToken } from "./session";
import { MINE_KEY, useAreaCountries } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: {
    checkCampaign: jest.fn(),
    addToCalendar: jest.fn(),
    listAreas: jest.fn(),
  },
}));
jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: { CAMPAIGN_ADDED: "campaign_added" },
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useAreaCountries: jest.fn(),
}));

const onBack = jest.fn();
const open = () =>
  renderAt(<ManualForm organisation="Sample Org" onBack={onBack} />, {
    path: "/my/add",
  });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 1 });
const alerts = () => screen.queryAllByRole("alert").map((a) => a.textContent);
// DIGIT Dropdowns are <select>s of option indexes in the test stub.
const choose = (label, index = 0) =>
  fireEvent.change(screen.getByLabelText(label), {
    target: { value: String(index) },
  });
const pick = (name) => fireEvent.click(screen.getByRole("radio", { name }));
// Questions that must be answered say so after their label ("* (required)").
const field = (label) => screen.getByLabelText(new RegExp(`^${label}\\b`));
const typeIn = (label, value) =>
  fireEvent.change(field(label), { target: { value } });

const NIGERIA = { key: "nigeria", name: "Nigeria", path: "Nigeria", level: 0 };
const ABIA = {
  key: "nigeria/abia",
  name: "Abia",
  path: "Nigeria / Abia",
  level: 1,
};

/** Go live (in the future), Polio and how long it runs, stopping at the last details. */
const toMore = ({ start = "2099-03-01", end = "2099-03-05" } = {}) => {
  if (start < "2099") {
    pick(/SHCC_AC_RUNNING/);
    typeIn("SHCC_AC_STARTED_ON", start);
  } else typeIn("SHCC_AC_GO_LIVE", start);
  pick("SHCC_DISEASE_POLIO");
  click("SHCC_AC_CONTINUE");
  typeIn("SHCC_AC_END", end);
  click("SHCC_AC_CONTINUE");
};
const chooseWhere = async () => {
  choose("SHCC_AC_COUNTRY", 0);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Abia" }));
};

describe("ManualForm", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    jest.useRealTimers();
    setToken("tok");
    useAreaCountries.mockReturnValue({ data: [NIGERIA], isLoading: false });
    calendarApi.listAreas.mockImplementation((parent) =>
      Promise.resolve({ Areas: parent === "nigeria" ? [ABIA] : [] }),
    );
  });

  it("shows the four steps and asks for the go-live date first", () => {
    open();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(
      expect.arrayContaining([
        "SHCC_AC_STEP_START",
        "SHCC_AC_STEP_TYPE",
        "SHCC_AC_STEP_LENGTH",
        "SHCC_AC_STEP_MORE",
      ]),
    );
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_GO_LIVE");
    // Nothing to continue with until there is a date; Enter asks for it.
    expect(screen.queryByRole("button", { name: "SHCC_AC_CONTINUE" })).toBeNull();
    fireEvent.keyDown(field("SHCC_AC_GO_LIVE"), { key: "Enter" });
    expect(alerts()).toEqual(["SHCC_AC_ERR_START"]);
    fireEvent.pointerDown(field("SHCC_AC_GO_LIVE"));
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    expect(alerts()).toEqual([]);
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
  });

  it("goes on when a date is picked; a typed one waits for Enter, and Back can go on again", () => {
    open();
    fireEvent.keyDown(field("SHCC_AC_GO_LIVE"), { key: "2" });
    typeIn("SHCC_AC_GO_LIVE", "0002-03-01");
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_GO_LIVE");
    fireEvent.keyDown(field("SHCC_AC_GO_LIVE"), { key: "Enter" });
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
    click("SHCC_AC_BACK");
    expect(field("SHCC_AC_GO_LIVE")).toHaveValue("2099-03-01");
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
    click("SHCC_AC_BACK");
    fireEvent.pointerDown(field("SHCC_AC_GO_LIVE"));
    typeIn("SHCC_AC_GO_LIVE", "2099-04-01");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
  });

  it("asks if the campaign is upcoming or ongoing, and offers only the dates that fit", () => {
    const today = todayIso();
    open();
    expect(screen.getByRole("radio", { name: /SHCC_AC_UPCOMING/ })).toBeChecked();
    expect(field("SHCC_AC_GO_LIVE")).toHaveAttribute("min", today);
    expect(field("SHCC_AC_GO_LIVE")).not.toHaveAttribute("max");
    // A day that does not fit is not gone on with.
    typeIn("SHCC_AC_GO_LIVE", "2020-01-01");
    expect(alerts()).toEqual(["SHCC_AC_ERR_START_BEFORE"]);

    pick(/SHCC_AC_RUNNING/);
    expect(alerts()).toEqual([]);
    expect(field("SHCC_AC_STARTED_ON")).toHaveAttribute("max", today);
    expect(field("SHCC_AC_STARTED_ON")).not.toHaveAttribute("min");
    expect(field("SHCC_AC_STARTED_ON")).toHaveValue("2020-01-01");
    pick(/SHCC_AC_UPCOMING/);
    expect(field("SHCC_AC_GO_LIVE")).toHaveValue("");
    pick(/SHCC_AC_RUNNING/);
    typeIn("SHCC_AC_STARTED_ON", "2020-01-02");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
  });

  it("offers an ongoing campaign only lengths that end today or later", () => {
    const ago = (n) => new Date(Date.parse(todayIso()) - n * 86400000).toISOString().slice(0, 10);
    open();
    pick(/SHCC_AC_RUNNING/);
    typeIn("SHCC_AC_STARTED_ON", ago(6));
    pick("SHCC_DISEASE_POLIO");
    click("SHCC_AC_CONTINUE");
    // Started 6 days ago: 1, 3 and 5 days are over; 7 days ends today.
    expect(screen.getAllByRole("radio").map((r) => r.disabled)).toEqual([true, true, true, false, false, false]);
    expect(field("SHCC_AC_END")).toHaveAttribute("min", todayIso());
    typeIn("SHCC_AC_DAYS", "6");
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_END_PAST"]);
    typeIn("SHCC_AC_DAYS", "7");
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_MORE");
  });

  it("offers diseases as cards, then the types of the disease chosen", () => {
    open();
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    const diseases = screen.getByRole("group", { name: "SHCC_AC_DISEASE" });
    expect(within(diseases).getAllByRole("radio")).toHaveLength(6);
    expect(diseases.querySelectorAll("svg")).toHaveLength(6);
    expect(screen.queryByRole("group", { name: "SHCC_AC_CAMPAIGN_TYPE" })).toBeNull();
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toContain("SHCC_AC_ERR_DISEASE");

    // Malaria has several types: one must be chosen.
    pick("SHCC_DISEASE_MALARIA");
    expect(alerts()).toEqual([]);
    const types = () =>
      within(screen.getByRole("group", { name: "SHCC_AC_CAMPAIGN_TYPE" })).getAllByRole("radio");
    expect(types()).toHaveLength(3);
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_TYPE"]);
    fireEvent.click(types()[1]);
    expect(alerts()).toEqual([]);

    // Polio has one: it is chosen already.
    pick("SHCC_DISEASE_POLIO");
    expect(types()).toHaveLength(1);
    expect(types()[0]).toBeChecked();
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_LENGTH");
  });

  it("works out the end date from the length, by card, by number or by date", () => {
    open();
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    pick("SHCC_DISEASE_POLIO");
    click("SHCC_AC_CONTINUE");
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_END"]);

    const cards = screen.getAllByRole("radio");
    expect(cards).toHaveLength(6);
    fireEvent.click(cards[2]); // 5 days
    expect(alerts()).toEqual([]);
    expect(field("SHCC_AC_END")).toHaveValue("2099-03-05");
    expect(field("SHCC_AC_DAYS")).toHaveValue("5");

    typeIn("SHCC_AC_DAYS", "10");
    expect(field("SHCC_AC_END")).toHaveValue("2099-03-10");
    cards.forEach((c) => expect(c).not.toBeChecked());

    typeIn("SHCC_AC_END", "2099-03-07");
    expect(field("SHCC_AC_DAYS")).toHaveValue("7");
    expect(cards[3]).toBeChecked();
    // An end before the start is not taken.
    typeIn("SHCC_AC_END", "2099-02-01");
    expect(field("SHCC_AC_END")).toHaveValue("2099-03-07");

    // A new go-live date keeps the length.
    click("SHCC_AC_STEP_START");
    typeIn("SHCC_AC_GO_LIVE", "2099-04-01");
    click("SHCC_AC_CONTINUE");
    expect(field("SHCC_AC_END")).toHaveValue("2099-04-07");
  });

  it("moves focus to the first field with an error", () => {
    jest.useFakeTimers();
    open();
    fireEvent.keyDown(field("SHCC_AC_GO_LIVE"), { key: "Enter" });
    act(() => jest.runOnlyPendingTimers());
    expect(field("SHCC_AC_GO_LIVE")).toHaveFocus();
    fireEvent.pointerDown(field("SHCC_AC_GO_LIVE"));
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    click("SHCC_AC_CONTINUE");
    act(() => jest.runOnlyPendingTimers());
    expect(screen.getAllByRole("radio")[0]).toHaveFocus();
  });

  it("goes back to the start from the first step, and to the step before after that", () => {
    open();
    click("SHCC_AC_BACK");
    expect(onBack).toHaveBeenCalledTimes(1);
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
    click("SHCC_AC_BACK");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_GO_LIVE");
  });

  it("opens only finished steps from the stepper", () => {
    open();
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    click("SHCC_AC_STEP_MORE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
    click("SHCC_AC_STEP_START");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_GO_LIVE");
  });

  it("shows the summary from the second step, and adds to it as questions are answered", () => {
    open();
    expect(screen.queryByText("SHCC_AC_SUMMARY")).toBeNull();
    typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
    const side = within(screen.getByRole("complementary"));
    expect(side.getByText("SHCC_AC_SUMMARY")).toBeInTheDocument();
    expect(side.getByText(/^SHCC_AC_SUM_STARTS/)).toBeInTheDocument();
    expect(side.queryByText("SHCC_AC_SUM_CAMPAIGN")).toBeNull();
    pick("SHCC_DISEASE_POLIO");
    expect(side.getByText("SHCC_AC_SUM_CAMPAIGN")).toBeInTheDocument();
    click("SHCC_AC_CONTINUE");
    typeIn("SHCC_AC_DAYS", "5");
    expect(side.queryByText(/^SHCC_AC_SUM_STARTS/)).toBeNull();
  });

  it("checks the events inside the campaign dates", () => {
    open();
    toMore({ start: "2099-03-10", end: "2099-03-20" });
    click("SHCC_AC_ADD_EVENTS");
    expect(screen.getByText("SHCC_AC_EVENT_TRAINING")).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_START_OF")[0], {
      target: { value: "2099-03-01" },
    });
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_END_OF")[0], {
      target: { value: "2099-03-02" },
    });
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toContain("SHCC_AC_ERR_EVENT_OUTSIDE");
    click("SHCC_AC_REMOVE_EVENTS");
    expect(screen.queryByText("SHCC_AC_EVENT_TRAINING")).toBeNull();
    expect(alerts()).not.toContain("SHCC_AC_ERR_EVENT_OUTSIDE");
  });

  it("adds the partner's own event and asks for its name", () => {
    open();
    toMore({ end: "2099-03-20" });
    click("SHCC_AC_ADD_EVENTS");
    click("SHCC_AC_ADD_OWN_EVENT");
    const name = screen.getByLabelText("SHCC_AC_EVENT_NAME");
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_START_OF")[3], {
      target: { value: "2099-03-02" },
    });
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toContain("SHCC_AC_ERR_EVENT_NAME");
    fireEvent.change(name, { target: { value: "Mop-up" } });
    expect(alerts()).not.toContain("SHCC_AC_ERR_EVENT_NAME");
    // Each row can be removed.
    fireEvent.click(
      screen.getAllByRole("button", { name: "SHCC_AC_REMOVE_EVENT" })[3],
    );
    expect(screen.queryByLabelText("SHCC_AC_EVENT_NAME")).toBeNull();
  });

  it("asks for a country and a Level 1 boundary", async () => {
    open();
    toMore();
    pick(/SHCC_AC_STAGE_PLANNED/);
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_COUNTRY"]);
    choose("SHCC_AC_COUNTRY", 0);
    expect(screen.getByText("SHCC_AC_BOUNDARIES_IN")).toBeInTheDocument();
    // Level 1 is asked for even while its list is loading.
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FIRST_LEVEL"]);
    await screen.findByRole("checkbox", { name: "Abia" });
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FIRST_LEVEL"]);
    expect(calendarApi.checkCampaign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Abia" }));
    expect(alerts()).toEqual([]);
  });

  it("asks for the stage, and publishes when nothing overlaps", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [] });
    calendarApi.addToCalendar.mockResolvedValue({ Campaign: { id: "new-1" } });
    const { queryClient } = open();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    toMore();
    await chooseWhere();
    expect(
      screen.getByRole("button", { name: "SHCC_AC_PUBLISH" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/SHCC_AC_STAGE_ONGOING/)).toBeDisabled();
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_STAGE"]);
    fireEvent.click(screen.getByLabelText(/SHCC_AC_STAGE_CONFIRMED/));
    click("SHCC_AC_PUBLISH");
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns"),
    );

    const sent = calendarApi.addToCalendar.mock.calls[0][0];
    expect(sent).toMatchObject({
      projectType: "POLIO",
      areas: [{ path: ["Nigeria", "Abia"] }],
      stage: "CONFIRMED",
      sourceSystem: "MANUAL",
      organisationName: "Sample Org",
    });
    expect(sent.campaignName).toBeTruthy();
    expect(calendarApi.checkCampaign.mock.calls[0][0]).toEqual(sent);
    expect(track).toHaveBeenCalledWith("campaign_added", {
      source: "manual",
      campaign_type: "POLIO",
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: MINE_KEY });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["calendar-campaigns"],
    });
  });

  it("makes Ongoing the only stage once the campaign has started", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [] });
    calendarApi.addToCalendar.mockResolvedValue({ Campaign: { id: "new-1" } });
    open();
    toMore({ start: "2020-01-01", end: "2099-01-31" });
    await chooseWhere();
    expect(screen.getByText("SHCC_AC_LEAD_STAGE_STARTED")).toBeInTheDocument();
    expect(screen.getByLabelText(/SHCC_AC_STAGE_ONGOING/)).toBeChecked();
    expect(screen.getByLabelText(/SHCC_AC_STAGE_PLANNED/)).toBeDisabled();
    click("SHCC_AC_PUBLISH");
    await waitFor(() => expect(calendarApi.addToCalendar).toHaveBeenCalled());
    expect(calendarApi.addToCalendar.mock.calls[0][0].stage).toBe("CONFIRMED");
  });

  it("shows overlapping campaigns first: the cross goes back to edit, Add My Campaign Anyway adds", async () => {
    calendarApi.checkCampaign.mockResolvedValue({
      results: [
        {
          matchScore: 80,
          sharedBoundaryCount: 1,
          match: { suggestion: ["Agree on dates together."] },
          overlaps: [{ days: 3 }],
          otherCampaign: {
            id: "o1",
            campaignName: "Other round",
            projectType: "POLIO",
            organisationName: "Another Org",
            startDate: 1,
            endDate: 2,
          },
        },
      ],
    });
    calendarApi.addToCalendar.mockResolvedValue({ Campaign: { id: "new-1" } });
    open();
    toMore();
    await chooseWhere();
    fireEvent.click(screen.getByLabelText(/SHCC_AC_STAGE_PLANNED/));
    const publish = () => screen.getByRole("button", { name: "SHCC_AC_PUBLISH" });
    publish().focus();
    click("SHCC_AC_PUBLISH");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleName("SHCC_AC_OV_TITLE_SINGLE");
    expect(calendarApi.addToCalendar).not.toHaveBeenCalled();

    click("SHCC_AC_OV_CLOSE");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_MORE");
    // Keyboard focus is back on Publish, where it was before the popup.
    await waitFor(() => expect(publish()).toHaveFocus());

    click("SHCC_AC_PUBLISH");
    await screen.findByRole("alertdialog");
    click("SHCC_AC_ADD_ANYWAY");
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns"),
    );
  });

  it("says when the campaign is already on the calendar", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [] });
    calendarApi.addToCalendar.mockRejectedValue(
      Object.assign(new Error("dup"), {
        code: "CAMPAIGN_ALREADY_IN_CALENDAR",
        status: 400,
      }),
    );
    open();
    toMore();
    await chooseWhere();
    fireEvent.click(screen.getByLabelText(/SHCC_AC_STAGE_PLANNED/));
    click("SHCC_AC_PUBLISH");
    // A red toast for about 6 seconds: the error belongs to no one field.
    jest.useFakeTimers();
    expect(await screen.findByText("SHCC_AC_ADD_FAILED_TITLE. SHCC_AC_ALREADY")).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(6500);
    });
    expect(screen.queryByText("SHCC_AC_ADD_FAILED_TITLE. SHCC_AC_ALREADY")).toBeNull();
    jest.useRealTimers();
  });

  describe("before signing in", () => {
    const start = () => renderAt(<ManualForm guest onBack={onBack} />, { path: "/add" });
    const answer = () => {
      typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
      pick("SHCC_DISEASE_POLIO");
      click("SHCC_AC_CONTINUE");
      typeIn("SHCC_AC_DAYS", "5");
    };

    it("asks when, what and how long, then goes to sign-in", () => {
      start();
      const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
      expect(crumbs).not.toHaveTextContent("SHCC_AC_CRUMB_MINE");
      answer();
      expect(screen.getByText("SHCC_AC_GUEST_NEXT")).toBeInTheDocument();
      click("SHCC_AC_CONTINUE");
      expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
      expect(calendarApi.checkCampaign).not.toHaveBeenCalled();
    });

    it("opens the last details after signing in, with the answers kept, and forgets them once published", async () => {
      calendarApi.checkCampaign.mockResolvedValue({ results: [] });
      calendarApi.addToCalendar.mockResolvedValue({ Campaign: { id: "new-1" } });
      const first = start();
      answer();
      first.unmount();
      open();
      expect(heading()).toHaveTextContent("SHCC_AC_TITLE_MORE");
      await chooseWhere();
      pick(/SHCC_AC_STAGE_PLANNED/);
      click("SHCC_AC_PUBLISH");
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns"));
      expect(calendarApi.addToCalendar.mock.calls[0][0]).toMatchObject({
        projectType: "POLIO",
        startDate: Date.UTC(2099, 2, 1, 12),
        endDate: Date.UTC(2099, 2, 5, 12),
      });
      expect(loadDraft()).toBeNull();
    });

    it("comes back from sign-in to the last question answered", () => {
      const first = start();
      answer();
      first.unmount();
      start();
      expect(heading()).toHaveTextContent("SHCC_AC_TITLE_LENGTH");
      expect(field("SHCC_AC_DAYS")).toHaveValue("5");
    });

    it("lets someone with a platform sign in to connect it", () => {
      start();
      typeIn("SHCC_AC_GO_LIVE", "2099-03-01");
      click("SHCC_AC_BACK");
      click("SHCC_AC_GUEST_CONNECT");
      expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
      expect(loadDraft()).toBeNull();
    });
  });
});
