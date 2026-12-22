import { fireEvent, render, screen } from "@testing-library/react";
import DayView from "../../../../src/features/calendar-view/views/DayView";
import { campaign, day } from "../fixtures";

const today = day("2027-02-03");
const countries = [
  { key: "nigeria", name: "Nigeria" },
  { key: "", name: "SHCC_COUNTRY_NOT_GIVEN" },
];

describe("DayView", () => {
  it("groups today's campaigns by country, with campaigns without one last", () => {
    const list = [campaign({ id: "a", name: "In Nigeria" }), campaign({ id: "b", name: "Somewhere", countryKey: "" })];
    render(<DayView day={today} today={today} list={list} countries={countries} onOpen={jest.fn()} onDay={jest.fn()} />);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Nigeria", "SHCC_COUNTRY_NOT_GIVEN"]);
  });

  it("lists what starts in the next 14 days, and only that", () => {
    const list = [
      campaign({ id: "soon", name: "Soon", rounds: [{ s: day("2027-02-10"), e: day("2027-02-12") }] }),
      campaign({ id: "far", name: "Far", rounds: [{ s: day("2027-03-30"), e: day("2027-03-31") }] }),
    ];
    render(<DayView day={today} today={today} list={list} countries={countries} onOpen={jest.fn()} onDay={jest.fn()} />);
    expect(screen.getByText("SHCC_NONE_ON_DAY")).toBeInTheDocument();
    expect(screen.getByText("Soon")).toBeInTheDocument();
    expect(screen.queryByText("Far")).not.toBeInTheDocument();
  });

  it("goes to the next day with a campaign, and says when nothing starts soon", () => {
    const onDay = jest.fn();
    const list = [campaign({ rounds: [{ s: day("2027-05-01"), e: day("2027-05-02") }] })];
    render(<DayView day={today} today={today} list={list} countries={countries} onOpen={jest.fn()} onDay={onDay} />);
    expect(screen.getByText("SHCC_NOTHING_SOON")).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_GO_TO_NEXT"));
    expect(onDay).toHaveBeenCalledWith(day("2027-05-01"));
  });

  it("has nothing to go to when no campaign comes later", () => {
    render(<DayView day={today} today={today} list={[]} countries={countries} onOpen={jest.fn()} onDay={jest.fn()} />);
    expect(screen.queryByText("SHCC_GO_TO_NEXT")).not.toBeInTheDocument();
  });
});
