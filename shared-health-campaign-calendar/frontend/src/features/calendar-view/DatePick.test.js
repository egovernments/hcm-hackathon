import { fireEvent, render, screen } from "@testing-library/react";
import DatePick from "./DatePick";
import { campaign, day } from "../../../tests/features/calendar-view/fixtures";

const today = day("2027-02-03");
const list = [campaign()]; // 1–5 Feb 2027

const pick = (mode, cursor = today) => {
  const onPick = jest.fn();
  render(<DatePick mode={mode} cursor={cursor} today={today} list={list} onPick={onPick} />);
  return onPick;
};

describe("DatePick", () => {
  it("shows the month's days, marks days with campaigns and picks one", () => {
    const onPick = pick("day");
    expect(screen.getByRole("button", { name: /^February 2027/ })).toBeInTheDocument();
    const third = screen.getByRole("button", { name: "3 February 2027, SHCC_HAS_CAMPAIGNS" });
    expect(third).toHaveAttribute("aria-current", "date");
    expect(third).toHaveClass("is-today");
    expect(screen.getByRole("button", { name: "10 February 2027" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "10 February 2027" }));
    expect(onPick).toHaveBeenCalledWith(day("2027-02-10"));
  });

  it("moves a month at a time, across the year", () => {
    pick("week", day("2027-01-15"));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS_UNIT" }));
    expect(screen.getByRole("button", { name: /^December 2026/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT_UNIT" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT_UNIT" }));
    expect(screen.getByRole("button", { name: /^February 2027/ })).toBeInTheDocument();
  });

  it("picks a month in the month view, and moves a year at a time", () => {
    const onPick = pick("month");
    expect(screen.getByRole("button", { name: "February 2027, SHCC_HAS_CAMPAIGNS" })).toHaveAttribute("aria-current", "date");
    fireEvent.click(screen.getByRole("button", { name: "May 2027" }));
    expect(onPick).toHaveBeenCalledWith(day("2027-05-01"));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT_UNIT" }));
    expect(screen.getByRole("button", { name: "May 2028" })).toBeInTheDocument();
  });

  it("picks a year in the year view, twelve years at a time", () => {
    const onPick = pick("year");
    expect(screen.getByRole("button", { name: /2023–2034/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2027, SHCC_HAS_CAMPAIGNS" })).toHaveAttribute("aria-current", "date");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS_UNIT" }));
    fireEvent.click(screen.getByRole("button", { name: "2020" }));
    expect(onPick).toHaveBeenCalledWith(day("2020-02-01"));
  });

  it("goes from the years to the months to the days in the day view", () => {
    const onPick = pick("day");
    fireEvent.click(screen.getByRole("button", { name: /^February 2027/ }));
    expect(screen.getByRole("button", { name: /2023–2034/ })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "2030" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS_UNIT" }));
    fireEvent.click(screen.getByRole("button", { name: "June 2029" }));
    fireEvent.click(screen.getByRole("button", { name: "1 June 2029" }));
    expect(onPick).toHaveBeenCalledWith(day("2029-06-01"));
  });

  it("goes back from the years with the header label", () => {
    pick("month");
    fireEvent.click(screen.getByRole("button", { name: /^2027/ }));
    fireEvent.click(screen.getByRole("button", { name: /2023–2034/ }));
    expect(screen.getByRole("button", { name: "January 2027" })).toBeInTheDocument();
  });
});
