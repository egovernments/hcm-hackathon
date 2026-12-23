import { fireEvent, render, screen } from "@testing-library/react";
import MonthView from "./MonthView";
import { campaign, countryName, day } from "../../../../tests/features/calendar-view/fixtures";

const today = day("2027-02-03");

const renderMonth = (list) => {
  const handlers = { onOpen: jest.fn(), onDay: jest.fn(), onWeek: jest.fn(), onTip: jest.fn(), offTip: jest.fn() };
  render(<MonthView cursor={today} today={today} list={list} countryName={countryName} {...handlers} />);
  return handlers;
};

describe("MonthView", () => {
  it("draws every week of the month even with no campaigns", () => {
    renderMonth([]);
    expect(screen.getByRole("region", { name: "February 2027" })).toBeInTheDocument();
    // February 2027 starts on a Monday and has four full weeks.
    expect(screen.getAllByRole("button", { name: /SHCC_OPEN_WEEK_OF/ })).toHaveLength(4);
    expect(screen.getByRole("button", { name: /^Wednesday .*3.*SHCC_TODAY_LOWER$/ })).toBeInTheDocument();
  });

  it("shows a campaign as a bar that opens it and shows its hover card", () => {
    const { onOpen, onTip, offTip } = renderMonth([campaign()]);
    const bar = screen.getAllByRole("button", { name: /^nOPV2, Nigeria, Org A/ })[0];
    fireEvent.mouseEnter(bar, { clientX: 5, clientY: 6 });
    expect(onTip).toHaveBeenCalledWith("c1", expect.anything());
    fireEvent.mouseLeave(bar);
    expect(offTip).toHaveBeenCalled();
    fireEvent.click(bar);
    expect(onOpen).toHaveBeenCalledWith("c1", bar);
  });

  it("stacks three campaigns a week and offers the rest as '+ more', which opens that week", () => {
    const list = ["a", "b", "c", "d", "e"].map((id) => campaign({ id, name: `Campaign ${id}` }));
    const { onWeek } = renderMonth(list);
    const more = screen.getAllByRole("button", { name: /SHCC_N_MORE_ON_MANY/ });
    expect(more.length).toBeGreaterThan(0);
    fireEvent.click(more[0]);
    expect(onWeek).toHaveBeenCalledWith(day("2027-02-01"));
  });

  it("opens a day and a week", () => {
    const { onDay, onWeek } = renderMonth([]);
    fireEvent.click(screen.getByRole("button", { name: /^Wednesday .*3/ }));
    expect(onDay).toHaveBeenCalledWith(today);
    fireEvent.click(screen.getAllByRole("button", { name: /SHCC_OPEN_WEEK_OF/ })[1]);
    expect(onWeek).toHaveBeenCalledWith(day("2027-02-08"));
  });

  it("outlines the date picked in the date picker", () => {
    render(
      <MonthView cursor={today} today={today} list={[]} countryName={countryName} onOpen={jest.fn()} onDay={jest.fn()} onWeek={jest.fn()} onTip={jest.fn()} offTip={jest.fn()} picked={day("2027-02-10")} />
    );
    expect(screen.getByRole("button", { name: /^Wednesday .*10/ }).parentElement).toHaveClass("is-picked");
  });
});
