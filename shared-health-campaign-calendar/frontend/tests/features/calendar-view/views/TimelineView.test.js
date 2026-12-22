import { fireEvent, render, screen } from "@testing-library/react";
import TimelineView from "../../../../src/features/calendar-view/views/TimelineView";
import { campaign, day } from "../fixtures";

const today = day("2027-02-03");
const countries = [
  { key: "chad", name: "Chad" },
  { key: "nigeria", name: "Nigeria" },
  { key: "", name: "SHCC_COUNTRY_NOT_GIVEN" },
];
const renderTimeline = (list) => {
  const handlers = { onOpen: jest.fn(), onTip: jest.fn(), offTip: jest.fn() };
  render(<TimelineView from={day("2027-02-01")} today={today} list={list} countries={countries} {...handlers} />);
  return handlers;
};

describe("TimelineView", () => {
  it("shows six months from today when there are no campaigns", () => {
    renderTimeline([]);
    const months = [...document.querySelectorAll(".hcal-tl-scale span")].map((s) => s.textContent);
    expect(months).toEqual(["Feb 2027", "Mar", "Apr", "May", "Jun", "Jul"]);
    expect(document.querySelector(".hcal-tl-group")).toBeNull();
  });

  it("groups campaigns by country with a row each, the country-less group included", () => {
    renderTimeline([campaign({ id: "a", name: "Nigeria one" }), campaign({ id: "b", name: "No country", countryKey: "" })]);
    expect([...document.querySelectorAll(".hcal-tl-group")].map((g) => g.textContent)).toEqual(["Nigeria 1", "SHCC_COUNTRY_NOT_GIVEN 1"]);
  });

  it("labels rounds that are wide enough, and opens a campaign from its name or a bar", () => {
    const rounds = [
      { s: day("2027-02-01"), e: day("2027-02-10") },
      { s: day("2027-03-01"), e: day("2027-03-01") },
    ];
    const { onOpen, onTip, offTip } = renderTimeline([campaign({ rounds })]);
    const bars = screen.getAllByRole("button", { name: /^Polio NID, SHCC_ROUND_N/ });
    expect(bars.map((b) => b.textContent)).toEqual(["SHCC_ROUND_SHORT", ""]);
    fireEvent.mouseEnter(bars[0], { clientX: 1, clientY: 2 });
    expect(onTip).toHaveBeenCalledWith("c1", expect.anything());
    fireEvent.mouseLeave(bars[0]);
    expect(offTip).toHaveBeenCalled();
    fireEvent.click(bars[1]);
    expect(onOpen).toHaveBeenCalledWith("c1", bars[1]);
    fireEvent.click(screen.getByRole("button", { name: "Polio NID" }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
