import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import ManualForm from "./ManualForm";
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
const choosePolio = () => {
  const polio = within(screen.getByLabelText("SHCC_AC_DISEASE"))
    .getAllByRole("option")
    .findIndex((o) => o.textContent === "SHCC_DISEASE_POLIO");
  choose("SHCC_AC_DISEASE", polio - 1);
  choose("SHCC_AC_CAMPAIGN_TYPE", 0);
};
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

/** Type, When (in the future) and Where, stopping at Stage. */
const toStage = async ({ start = "2099-03-01", end = "2099-03-05" } = {}) => {
  choosePolio();
  click("SHCC_AC_CONTINUE");
  typeIn("SHCC_AC_START", start);
  typeIn("SHCC_AC_END", end);
  click("SHCC_AC_CONTINUE");
  choose("SHCC_AC_COUNTRY", 0);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Abia" }));
  click("SHCC_AC_CONTINUE");
};

describe("ManualForm", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    setToken("tok");
    useAreaCountries.mockReturnValue({ data: [NIGERIA], isLoading: false });
    calendarApi.listAreas.mockImplementation((parent) =>
      Promise.resolve({ Areas: parent === "nigeria" ? [ABIA] : [] }),
    );
  });

  it("shows the four steps and asks for disease, then type", () => {
    open();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(
      expect.arrayContaining([
        "SHCC_AC_STEP_TYPE",
        "SHCC_AC_STEP_WHEN",
        "SHCC_AC_STEP_WHERE",
        "SHCC_AC_STEP_STAGE",
      ]),
    );
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
    expect(screen.getByLabelText("SHCC_AC_CAMPAIGN_TYPE")).toBeDisabled();
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_DISEASE", "SHCC_AC_ERR_TYPE"]);
    choosePolio();
    expect(alerts()).toEqual([]);
  });

  it("moves focus to the first field with an error", async () => {
    jest.useFakeTimers();
    open();
    click("SHCC_AC_CONTINUE");
    act(() => jest.runAllTimers());
    expect(screen.getByLabelText("SHCC_AC_DISEASE")).toHaveFocus();
  });

  it("goes back to the start from the first step, and to the step before after that", () => {
    open();
    click("SHCC_AC_BACK");
    expect(onBack).toHaveBeenCalledTimes(1);
    choosePolio();
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_WHEN");
    click("SHCC_AC_BACK");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
  });

  it("opens only finished steps from the stepper", () => {
    open();
    choosePolio();
    click("SHCC_AC_CONTINUE");
    click("SHCC_AC_STEP_STAGE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_WHEN");
    click("SHCC_AC_STEP_TYPE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_TYPE");
  });

  it("shows the summary once disease and type are chosen", () => {
    open();
    expect(screen.queryByText("SHCC_AC_SUMMARY")).toBeNull();
    choosePolio();
    const side = screen.getByRole("complementary");
    expect(within(side).getByText("SHCC_AC_SUMMARY")).toBeInTheDocument();
    expect(within(side).getByText("SHCC_AC_SUM_CAMPAIGN")).toBeInTheDocument();
    expect(within(side).queryByText("SHCC_AC_SUM_DATES")).toBeNull();
  });

  it("checks the dates and the events inside them", () => {
    open();
    choosePolio();
    click("SHCC_AC_CONTINUE");
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_START", "SHCC_AC_ERR_END"]);
    typeIn("SHCC_AC_START", "2099-03-10");
    typeIn("SHCC_AC_END", "2099-03-01");
    // An end before the start is not taken.
    expect(field("SHCC_AC_END")).toHaveValue("");
    typeIn("SHCC_AC_END", "2099-03-20");

    click("SHCC_AC_ADD_EVENTS");
    expect(screen.getByText("SHCC_AC_EVENT_TRAINING")).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_START_OF")[0], {
      target: { value: "2099-03-01" },
    });
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_END_OF")[0], {
      target: { value: "2099-03-02" },
    });
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_EVENT_OUTSIDE"]);

    click("SHCC_AC_REMOVE_EVENTS");
    expect(screen.queryByText("SHCC_AC_EVENT_TRAINING")).toBeNull();
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_WHERE");
  });

  it("adds the partner's own event and asks for its name", () => {
    open();
    choosePolio();
    click("SHCC_AC_CONTINUE");
    typeIn("SHCC_AC_START", "2099-03-01");
    typeIn("SHCC_AC_END", "2099-03-20");
    click("SHCC_AC_ADD_EVENTS");
    click("SHCC_AC_ADD_OWN_EVENT");
    const name = screen.getByLabelText("SHCC_AC_EVENT_NAME");
    fireEvent.change(screen.getAllByLabelText("SHCC_AC_EVENT_START_OF")[3], {
      target: { value: "2099-03-02" },
    });
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_EVENT_NAME"]);
    fireEvent.change(name, { target: { value: "Mop-up" } });
    expect(alerts()).toEqual([]);
    // Each row can be removed.
    fireEvent.click(
      screen.getAllByRole("button", { name: "SHCC_AC_REMOVE_EVENT" })[3],
    );
    expect(screen.queryByLabelText("SHCC_AC_EVENT_NAME")).toBeNull();
  });

  it("asks for a country and a Level 1 boundary", async () => {
    open();
    choosePolio();
    click("SHCC_AC_CONTINUE");
    typeIn("SHCC_AC_START", "2099-03-01");
    typeIn("SHCC_AC_END", "2099-03-05");
    click("SHCC_AC_CONTINUE");
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_COUNTRY"]);
    choose("SHCC_AC_COUNTRY", 0);
    expect(screen.getByText("SHCC_AC_BOUNDARIES_IN")).toBeInTheDocument();
    // Level 1 is asked for even while its list is loading.
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FIRST_LEVEL"]);
    await screen.findByRole("checkbox", { name: "Abia" });
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FIRST_LEVEL"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Abia" }));
    click("SHCC_AC_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_STAGE");
  });

  it("asks for the stage, and publishes when nothing overlaps", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [] });
    calendarApi.addToCalendar.mockResolvedValue({ Campaign: { id: "new-1" } });
    const { queryClient } = open();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await toStage();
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
    await toStage({ start: "2020-01-01", end: "2099-01-01" });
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
    await toStage();
    fireEvent.click(screen.getByLabelText(/SHCC_AC_STAGE_PLANNED/));
    const publish = () => screen.getByRole("button", { name: "SHCC_AC_PUBLISH" });
    publish().focus();
    click("SHCC_AC_PUBLISH");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleName("SHCC_AC_OV_TITLE_SINGLE");
    expect(calendarApi.addToCalendar).not.toHaveBeenCalled();

    click("SHCC_AC_OV_CLOSE");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(heading()).toHaveTextContent("SHCC_AC_TITLE_STAGE");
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
    await toStage();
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
});
