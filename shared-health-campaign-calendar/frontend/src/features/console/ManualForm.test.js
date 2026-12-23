import { act, fireEvent, render, screen, within } from "@testing-library/react";
import ManualForm, { SimilarAlert } from "./ManualForm";
import { getToken, setToken } from "./session";
import { MINE_KEY, useAreaCountries, useCampaignTypes } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { checkCampaign: jest.fn(), addToCalendar: jest.fn() } }));
jest.mock("../../telemetry", () => ({ track: jest.fn(), EVENTS: { CAMPAIGN_ADDED: "campaign_added" } }));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useCampaignTypes: jest.fn(),
  useAreaCountries: jest.fn(),
}));

const onBack = jest.fn();
const open = (props = {}) => renderAt(<ManualForm organisation="Helping Hands" onBack={onBack} {...props} />, { path: "/my/add" });
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 1 });
// The type is a DIGIT Dropdown (a <select> of option indexes in the test stub): pick the first type.
const pickType = () => fireEvent.change(screen.getByLabelText("SHCC_CS_FIELD_TYPE"), { target: { value: "0" } });

/** Fills every step and stops at the review. */
const fillAll = () => {
  type("SHCC_CS_FIELD_NAME", " Polio round 2 ");
  pickType();
  click("SHCC_CS_CONTINUE");
  type("SHCC_CS_FIELD_START", "2027-03-01");
  type("SHCC_CS_FIELD_END", "2027-03-05");
  click("SHCC_CS_CONTINUE");
  type("SHCC_CS_FIELD_COUNTRY", "Nigeria");
  click("SHCC_CS_CONTINUE");
  fireEvent.click(screen.getByLabelText(/SHCC_CS_STAGE_CONFIRMED/));
  click("SHCC_CS_CONTINUE");
};

describe("ManualForm", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setToken("tok");
    useCampaignTypes.mockReturnValue({ data: [{ code: "POLIO", name: "Polio vaccination" }], isError: false });
    useAreaCountries.mockReturnValue({ data: [], isLoading: false });
  });

  it("asks one question a screen, checking each before moving on", () => {
    open();
    expect(screen.getByText("SHCC_CS_STEP_OF")).toBeInTheDocument();
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DETAILS");
    expect(screen.getByLabelText("SHCC_CS_FIELD_ORGANISATION")).toHaveValue("Helping Hands");
    expect(screen.queryByLabelText("SHCC_CS_ID_DHIS2")).toBeNull();
    click("SHCC_CS_CONTINUE");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["SHCC_CS_ERR_NAME", "SHCC_CS_ERR_TYPE"]);
    type("SHCC_CS_FIELD_NAME", "Round");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back to the choice of method from the first screen", () => {
    open();
    click("SHCC_CS_BACK");
    expect(onBack).toHaveBeenCalled();
  });

  it("adds and removes activities", () => {
    open();
    type("SHCC_CS_FIELD_NAME", "Round");
    pickType();
    click("SHCC_CS_CONTINUE");
    type("SHCC_CS_FIELD_START", "2027-03-01");
    type("SHCC_CS_FIELD_END", "2027-03-05");
    click("SHCC_CS_ADD_ACTIVITY");
    const activity = screen.getByRole("group", { name: "SHCC_CS_ACTIVITY_N" });
    expect(within(activity).getAllByLabelText("SHCC_CS_FIELD_START")[0]).toHaveValue("2027-03-01");
    click("SHCC_CS_CONTINUE");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ERR_STEP_WHAT");
    fireEvent.change(within(activity).getByLabelText("SHCC_CS_ACTIVITY_WHAT"), { target: { value: "Door to door" } });
    fireEvent.change(within(activity).getByLabelText("SHCC_CS_FIELD_START"), { target: { value: "2027-03-02" } });
    fireEvent.change(within(activity).getByLabelText("SHCC_CS_FIELD_END"), { target: { value: "2027-03-03" } });
    click("SHCC_CS_ADD_ACTIVITY");
    expect(screen.getAllByRole("group", { name: "SHCC_CS_ACTIVITY_N" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: /SHCC_CS_REMOVE_ACTIVITY/ })[1]);
    click("SHCC_CS_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_WHERE");
    click("SHCC_CS_BACK");
    expect(screen.getByLabelText("SHCC_CS_ACTIVITY_WHAT")).toHaveValue("Door to door");
  });

  it("asks for the stage", () => {
    open();
    type("SHCC_CS_FIELD_NAME", "Round");
    pickType();
    click("SHCC_CS_CONTINUE");
    type("SHCC_CS_FIELD_START", "2027-03-01");
    type("SHCC_CS_FIELD_END", "2027-03-05");
    click("SHCC_CS_CONTINUE");
    type("SHCC_CS_FIELD_COUNTRY", "Nigeria");
    click("SHCC_CS_CONTINUE");
    click("SHCC_CS_CONTINUE");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ERR_STAGE");
  });

  it("opens a finished step again from the stepper, but not one still ahead", () => {
    open();
    type("SHCC_CS_FIELD_NAME", "Round");
    pickType();
    click("SHCC_CS_CONTINUE");
    click("SHCC_CS_STEP_STAGE");
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DATES");
    click("SHCC_CS_STEP_DETAILS");
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DETAILS");
    expect(screen.getByLabelText("SHCC_CS_FIELD_NAME")).toHaveValue("Round");
  });

  it("reviews, lets the partner change an answer, then publishes", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [] });
    calendarApi.addToCalendar.mockResolvedValue({ action: "ADDED" });
    const { queryClient } = open();
    queryClient.setQueryData(MINE_KEY, []);
    fillAll();
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_REVIEW");
    expect(screen.getByText("Polio vaccination")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_WHOLE_COUNTRY_SHORT")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_STAGE_CONFIRMED")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /SHCC_CS_CHANGE/ })[0]);
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DETAILS");
    type("SHCC_CS_FIELD_ORGANISATION", "");
    click("SHCC_CS_BACK_TO_REVIEW");
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_REVIEW");

    await act(async () => click("SHCC_CS_PUBLISH"));
    const details = {
      campaignName: "Polio round 2",
      projectType: "POLIO",
      startDate: Date.UTC(2027, 2, 1, 12),
      endDate: Date.UTC(2027, 2, 5, 12),
      areas: [{ path: ["Nigeria"] }],
      sourceSystem: "MANUAL",
      stage: "CONFIRMED",
    };
    expect(calendarApi.checkCampaign).toHaveBeenCalledWith(details, "tok");
    expect(calendarApi.addToCalendar).toHaveBeenCalledWith(details, "tok");
    expect(track).toHaveBeenCalledWith("campaign_added", { source: "manual", campaign_type: "POLIO" });
    expect(queryClient.getQueryState(MINE_KEY).isInvalidated).toBe(true);
    expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns");
  });

  it("goes back to a step left unfinished from the review", async () => {
    open();
    fillAll();
    fireEvent.click(screen.getAllByRole("button", { name: /SHCC_CS_CHANGE/ })[3]);
    type("SHCC_CS_FIELD_START", "");
    click("SHCC_CS_BACK");
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_REVIEW");
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    await act(async () => click("SHCC_CS_PUBLISH"));
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DATES");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ERR_START");
    expect(calendarApi.checkCampaign).not.toHaveBeenCalled();
  });

  it("shows overlapping campaigns, and publishes anyway when asked", async () => {
    calendarApi.checkCampaign.mockResolvedValue({
      results: [{ clashId: "k", strength: "STRONG", matchScore: 92, reason: "Same area", otherCampaign: { campaignName: "Measles", organisationName: "UNICEF", startDate: Date.UTC(2027, 2, 2, 12), endDate: Date.UTC(2027, 2, 4, 12) } }],
    });
    calendarApi.addToCalendar.mockResolvedValue({});
    open();
    fillAll();
    await act(async () => click("SHCC_CS_PUBLISH"));
    const alert = screen.getByRole("alertdialog");
    expect(alert).toHaveTextContent("Measles");
    expect(alert).toHaveTextContent("SHCC_CS_MATCH_STRONG");
    expect(calendarApi.addToCalendar).not.toHaveBeenCalled();
    await act(async () => click("SHCC_CS_PUBLISH_ANYWAY"));
    expect(calendarApi.addToCalendar).toHaveBeenCalled();
  });

  it("goes back to edit from the overlap warning", async () => {
    calendarApi.checkCampaign.mockResolvedValue({ results: [{ strength: "GOOD" }] });
    open();
    fillAll();
    await act(async () => click("SHCC_CS_PUBLISH"));
    click("SHCC_CS_GO_BACK_EDIT");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(heading()).toHaveTextContent("SHCC_CS_STEP_DETAILS");
  });

  it("adds even when the overlap check fails", async () => {
    calendarApi.checkCampaign.mockRejectedValue(Object.assign(new Error("down"), { status: 500 }));
    calendarApi.addToCalendar.mockRejectedValue(Object.assign(new Error("dup"), { code: "CAMPAIGN_ALREADY_IN_CALENDAR" }));
    open();
    fillAll();
    await act(async () => click("SHCC_CS_PUBLISH"));
    expect(calendarApi.addToCalendar).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ALREADY_IN_CALENDAR");
    expect(screen.getByRole("button", { name: "SHCC_CS_PUBLISH" })).toBeEnabled();
  });

  it("shows the service's reason when adding fails", async () => {
    calendarApi.checkCampaign.mockResolvedValue(null);
    calendarApi.addToCalendar.mockRejectedValueOnce(new Error("End date is after the plan")).mockRejectedValueOnce({});
    open();
    fillAll();
    await act(async () => click("SHCC_CS_PUBLISH"));
    expect(screen.getByRole("alert")).toHaveTextContent("End date is after the plan");
    await act(async () => click("SHCC_CS_PUBLISH"));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ADD_FAILED");
  });

  it("stops when the sign-in has expired", async () => {
    calendarApi.checkCampaign.mockRejectedValue(Object.assign(new Error("expired"), { status: 401 }));
    open();
    fillAll();
    await act(async () => click("SHCC_CS_PUBLISH"));
    expect(getToken()).toBeNull();
    expect(calendarApi.addToCalendar).not.toHaveBeenCalled();
  });

  it("marks a campaign from another platform, and asks for its id there", () => {
    useCampaignTypes.mockReturnValue({ data: undefined, isError: true });
    open({ platform: "DHIS2" });
    expect(screen.getByText("SHCC_CS_FROM_PLATFORM_NOTE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_TYPES_FAILED")).toBeInTheDocument();
    type("SHCC_CS_ID_DHIS2", "IpHINAT79UW");
    expect(screen.getByLabelText("SHCC_CS_ID_DHIS2")).toHaveValue("IpHINAT79UW");
  });
});

describe("SimilarAlert", () => {
  it("names campaigns with little detail plainly", () => {
    render(<SimilarAlert results={[{ otherCampaign: { campaignNumber: "CMP-9" } }, {}]} onEdit={jest.fn()} onPublish={jest.fn()} busy />);
    expect(screen.getByText("CMP-9")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_A_CAMPAIGN")).toBeInTheDocument();
    expect(screen.getAllByText("SHCC_CS_MATCH_GOOD")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "SHCC_CS_PUBLISH_ANYWAY" })).toBeDisabled();
    expect(screen.getByRole("heading", { name: "SHCC_CS_SIMILAR_TITLE" })).toHaveFocus();
  });
});
