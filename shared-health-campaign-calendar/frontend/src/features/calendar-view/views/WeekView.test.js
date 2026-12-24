import { fireEvent, render, screen, within } from "@testing-library/react";
import WeekView from "./WeekView";
import { campaign, countryName, day } from "../../../../tests/features/calendar-view/fixtures";

const today = day("2027-02-03");
const row = (name) => screen.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) }).closest("section");

describe("WeekView", () => {
  it("shows all seven days, saying when a day has no campaigns", () => {
    render(<WeekView cursor={today} today={today} list={[]} countryName={countryName} onOpen={jest.fn()} />);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(7);
    expect(screen.getAllByText("SHCC_NO_CAMPAIGNS")).toHaveLength(7);
    expect(row("Wednesday 3 February, SHCC_TODAY_LOWER")).toHaveClass("is-today");
  });

  it("says where in the campaign each day is", () => {
    const list = [
      campaign({ id: "a", name: "Five days", rounds: [{ s: day("2027-02-01"), e: day("2027-02-05") }] }),
      campaign({ id: "b", name: "One day", rounds: [{ s: day("2027-02-06"), e: day("2027-02-06") }] }),
    ];
    render(<WeekView cursor={today} today={today} list={list} countryName={countryName} onOpen={jest.fn()} />);
    expect(within(row("Monday 1")).getByRole("button")).toHaveTextContent("SHCC_STARTS_THIS_DAY");
    expect(within(row("Tuesday 2")).getByRole("button")).toHaveTextContent("SHCC_DAY_N_OF");
    expect(within(row("Wednesday 3")).getByRole("button")).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(within(row("Friday 5")).getByRole("button")).toHaveTextContent("SHCC_ENDS_THIS_DAY");
    // Ongoing on every one of its days, not only on today's.
    ["Monday 1", "Tuesday 2", "Friday 5"].forEach((name) => expect(within(row(name)).getByRole("button")).toHaveTextContent("SHCC_STATUS_ONGOING"));
    expect(within(row("Saturday 6")).getByRole("button")).toHaveTextContent("SHCC_ONE_DAY");
    expect(row("Saturday 6")).toHaveClass("is-wkend");
  });

  it("marks finished and planned campaigns, names rounds, and opens a campaign", () => {
    const onOpen = jest.fn();
    const list = [
      campaign({ id: "done", name: "Done", rounds: [{ s: day("2027-02-01"), e: day("2027-02-02") }] }),
      campaign({ id: "later", name: "Later", stage: "planned", rounds: [{ s: day("2027-02-04"), e: day("2027-02-05") }] }),
      campaign({
        id: "rounds",
        name: "Rounds",
        source: "dhis2",
        rounds: [
          { s: day("2027-01-01"), e: day("2027-01-02") },
          { s: day("2027-02-06"), e: day("2027-02-07") },
        ],
      }),
    ];
    render(<WeekView cursor={today} today={today} list={list} countryName={countryName} onOpen={onOpen} />);
    expect(within(row("Monday 1")).getByRole("button")).toHaveTextContent("SHCC_STATUS_COMPLETED");
    const later = within(row("Thursday 4")).getByRole("button");
    expect(later).toHaveTextContent("SHCC_STATUS_PLANNED");
    expect(later).not.toHaveTextContent("SHCC_ROUND_N");
    expect(within(row("Saturday 6")).getByRole("button")).toHaveTextContent("SHCC_ROUND_N");
    fireEvent.click(later);
    expect(onOpen).toHaveBeenCalledWith("later", later);
  });

  it("outlines the day picked in the date picker and scrolls to it", () => {
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<WeekView cursor={today} today={today} list={[]} countryName={countryName} onOpen={jest.fn()} picked={day("2027-02-04")} />);
    expect(row("Thursday 4")).toHaveClass("is-picked");
    expect(row("Friday 5")).not.toHaveClass("is-picked");
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    delete Element.prototype.scrollIntoView;
  });
});
