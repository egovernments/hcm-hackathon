import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { campaign, countryName, day } from "../../../tests/features/calendar-view/fixtures";

// The state and district filter reads the area list: it has its own tests.
jest.mock("./PlaceFilter", () => ({ __esModule: true, default: () => null, usePlaceIds: jest.fn(() => ({ ids: null, loading: false, failed: false })) }));
jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../telemetry/events").EVENTS,
}));
jest.mock("./useCalendarData", () => ({ useCampaignAreas: () => ({ areas: [], isLoading: false }) }));
// Today is fixed so the month shown is known.
jest.mock("./dates", () => {
  const actual = jest.requireActual("./dates");
  return { ...actual, todayDay: jest.fn(() => actual.mk(2027, 1, 3)) };
});

const { track, EVENTS } = require("../../telemetry");
const { todayDay } = require("./dates");
const CalendarBoard = require("./CalendarBoard").default;

const campaigns = [
  campaign(),
  campaign({ id: "c2", name: "SMC", intervention: "SMC round", disease: "malaria", organisation: "Org B", rounds: [{ s: day("2027-02-15"), e: day("2027-02-18") }] }),
];
const READY = { isLoading: false, isError: false, refetch: jest.fn(), sample: false, empty: null };

const show = (props = {}) =>
  render(<CalendarBoard campaigns={campaigns} status={READY} heading={<h1>Nigeria</h1>} countryName={countryName} onCountries={jest.fn()} {...props} />);

const dateField = () => screen.getByRole("button", { name: /SHCC_DATE/ });
const pickView = (name) => fireEvent.click(screen.getByRole("radio", { name }));
const key = (k, target = document.body) => fireEvent.keyDown(target, { key: k });

beforeEach(() => track.mockClear());
afterEach(() => {
  document.documentElement.style.overflow = "";
});

describe("CalendarBoard", () => {
  it("opens on today's month, with the date field and the page's heading", () => {
    show();
    expect(screen.getByRole("heading", { level: 1, name: "Nigeria" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "February 2027" })).toBeInTheDocument();
    expect(dateField()).toHaveTextContent("Wed, 3 Feb 2027");
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_MONTH" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "SHCC_BACK_TO_TODAY" })).not.toBeInTheDocument();
    expect(screen.getByText("SHCC_N_CAMPAIGNS_SHOWN_MANY")).toBeInTheDocument();
  });

  it("switches views with the toggle and the D, W, M, Y keys, and records each", () => {
    show();
    pickView("SHCC_VIEW_YEAR");
    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_VIEW_CHANGED, { view: "year" });
    expect(screen.getByRole("heading", { level: 2, name: "2027" })).toBeInTheDocument();
    act(() => key("w"));
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_WEEK" })).toBeChecked();
    act(() => key("d"));
    expect(screen.getByRole("heading", { level: 2, name: /February 3, 2027/ })).toBeInTheDocument();
    act(() => key("m"));
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_MONTH" })).toBeChecked();
    act(() => key("d", screen.getByRole("radio", { name: "SHCC_VIEW_MONTH" })));
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_MONTH" })).toBeChecked();
  });

  it("moves with the arrow keys in every view, and goes back to today", () => {
    show();
    act(() => key("ArrowRight"));
    expect(screen.getByRole("region", { name: "March 2027" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_BACK_TO_TODAY" })).toHaveAttribute("data-variation", "secondary");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK_TO_TODAY" }));
    expect(screen.getByRole("region", { name: "February 2027" })).toBeInTheDocument();
    pickView("SHCC_VIEW_DAY");
    act(() => key("ArrowLeft"));
    expect(dateField()).toHaveTextContent("Tue, 2 Feb 2027");
    pickView("SHCC_VIEW_WEEK");
    act(() => key("ArrowRight"));
    expect(dateField()).toHaveTextContent("Tue, 9 Feb 2027");
    pickView("SHCC_VIEW_YEAR");
    act(() => key("ArrowRight"));
    expect(screen.getByRole("heading", { level: 2, name: "2028" })).toBeInTheDocument();
    act(() => key("t"));
    expect(screen.getByRole("heading", { level: 2, name: "2027" })).toBeInTheDocument();
  });

  it("picks a date in the date picker, which closes on Escape or a click outside", () => {
    show();
    pickView("SHCC_VIEW_DAY");
    fireEvent.click(dateField());
    const pop = screen.getByRole("dialog", { name: "SHCC_PICK_A_DATE" });
    fireEvent.click(within(pop).getByRole("button", { name: "10 February 2027" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(dateField()).toHaveTextContent("Wed, 10 Feb 2027");
    expect(dateField()).toHaveFocus();
    fireEvent.click(dateField());
    act(() => key("Escape"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(dateField());
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("filters by disease, organisation and platform, says when nothing matches, and clears the filters", () => {
    show();
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    fireEvent.click(within(group).getByRole("button", { name: "SHCC_ALL_DISEASES" })); // empties the boxes
    fireEvent.click(within(group).getByRole("button", { name: /^SHCC_DISEASE_MALARIA_SHORT/ }));
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "disease", filter_value: "malaria" });
    expect(screen.getByRole("button", { name: "SHCC_FILTER_N" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "SHCC_FILTER_SOURCES" })).getAllByRole("checkbox")[0]);
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "source", filter_value: "hcm" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Org A" }));
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "organisation" });
    expect(screen.getByRole("heading", { name: "SHCC_NO_MATCH" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLEAR_FILTERS" }));
    expect(screen.queryByText("SHCC_NO_MATCH")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_FILTER" })).toBeInTheDocument();
  });

  it("filters by campaign type, which follows the diseases picked", () => {
    show();
    const types = () => screen.getByRole("group", { name: "SHCC_FILTER_TYPES" });
    expect(within(types()).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["nOPV2", "SMC round"]);
    fireEvent.click(within(types()).getByRole("checkbox", { name: "SMC round" }));
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "campaign_type", filter_value: "SMC round" });
    expect(screen.queryAllByRole("button", { name: /^nOPV2, Nigeria/ })).toHaveLength(0);
    // Polio has no SMC round: picking it drops the type.
    fireEvent.click(within(screen.getByRole("group", { name: "SHCC_DISEASE" })).getByRole("button", { name: "SHCC_ALL_DISEASES" }));
    fireEvent.click(within(screen.getByRole("group", { name: "SHCC_DISEASE" })).getByRole("button", { name: /^SHCC_DISEASE_POLIO_SHORT/ }));
    expect(within(types()).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["nOPV2"]);
    expect(screen.getAllByRole("button", { name: /^nOPV2, Nigeria/ }).length).toBeGreaterThan(0);
  });

  it("shows loading, failure with a retry, and an empty page above the dates", () => {
    const refetch = jest.fn();
    const { rerender } = show({ status: { ...READY, isLoading: true } });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_LOADING_CAMPAIGNS");
    rerender(<CalendarBoard campaigns={[]} status={{ ...READY, isError: true, refetch }} heading={null} countryName={countryName} onCountries={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_TRY_AGAIN" }));
    expect(refetch).toHaveBeenCalled();
    rerender(<CalendarBoard campaigns={[]} status={{ ...READY, empty: "SHCC_NONE_IN_COUNTRY" }} heading={null} countryName={countryName} onCountries={jest.fn()} />);
    expect(screen.getByText("SHCC_NONE_IN_COUNTRY")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "February 2027" })).toBeInTheDocument();
  });

  it("opens a campaign's details, holds the page still, and closes with Escape", () => {
    show();
    const bar = screen.getAllByRole("button", { name: /^nOPV2, Nigeria, Org A/ })[0];
    fireEvent.mouseEnter(bar, { clientX: 100, clientY: 100 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("nOPV2");
    fireEvent.mouseLeave(bar);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.click(bar);
    expect(track).toHaveBeenCalledWith(EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1", source: "hcm", campaign_type: "polio" });
    expect(screen.getByRole("dialog", { name: "nOPV2" })).toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe("hidden");
    act(() => key("m"));
    expect(screen.getByRole("dialog", { name: "nOPV2" })).toBeInTheDocument();
    act(() => key("Escape"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(bar).toHaveFocus();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("opens the campaign the address names once the list arrives, at its dates", () => {
    const { rerender } = show({ campaigns: [], openId: "c2" });
    rerender(<CalendarBoard campaigns={campaigns} status={READY} heading={null} countryName={countryName} onCountries={jest.fn()} openId="c2" />);
    expect(screen.getByRole("dialog", { name: "SMC round" })).toBeInTheDocument();
    expect(dateField()).toHaveTextContent("Mon, 15 Feb 2027");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a short message after saving a calendar file, then hides it", () => {
    jest.useFakeTimers();
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    show();
    fireEvent.click(screen.getAllByRole("button", { name: /^nOPV2, Nigeria/ })[0]);
    fireEvent.click(screen.getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.click(screen.getByRole("option", { name: /SHCC_ICS_FILE/ }));
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_ICS_DONE");
    act(() => jest.advanceTimersByTime(4100));
    expect(screen.queryByText("SHCC_ICS_DONE")).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it("opens the filters over the calendar on small screens and closes them with Escape", () => {
    show();
    const toggle = screen.getByRole("button", { name: "SHCC_FILTER" });
    const board = toggle.closest(".hcal");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(board).toHaveClass("is-filters");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "SHCC_CLOSE_FILTERS" })).toHaveFocus();
    act(() => key("Escape"));
    expect(board).not.toHaveClass("is-filters");
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE_FILTERS" }));
    expect(board).not.toHaveClass("is-filters");
  });

  it("opens a day from the month and a week from its row", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Wednesday .*10/ }));
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_DAY" })).toBeChecked();
    pickView("SHCC_VIEW_MONTH");
    fireEvent.click(screen.getAllByRole("button", { name: "SHCC_OPEN_WEEK_OF" })[1]);
    expect(screen.getByRole("radio", { name: "SHCC_VIEW_WEEK" })).toBeChecked();
  });

  it("moves to the new day past midnight, but leaves a day the reader chose", () => {
    const nextDay = (n) => {
      todayDay.mockReturnValue(day("2027-02-03") + n);
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    const before = todayDay();
    show();
    pickView("SHCC_VIEW_DAY");
    nextDay(1);
    expect(dateField()).toHaveTextContent("Thu, 4 Feb 2027");
    act(() => key("ArrowRight"));
    act(() => key("ArrowRight"));
    nextDay(2);
    expect(dateField()).toHaveTextContent("Sat, 6 Feb 2027");
    todayDay.mockReturnValue(before);
  });
});
