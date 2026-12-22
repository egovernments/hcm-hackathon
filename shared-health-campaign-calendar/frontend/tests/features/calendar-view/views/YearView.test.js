import { fireEvent, render, screen } from "@testing-library/react";
import YearView from "../../../../src/features/calendar-view/views/YearView";
import { campaign, day } from "../fixtures";

describe("YearView", () => {
  const list = [
    campaign({ id: "a", rounds: [{ s: day("2027-02-01"), e: day("2027-02-05") }] }),
    campaign({ id: "b", rounds: [{ s: day("2027-02-03"), e: day("2027-02-04") }] }),
    ...["c", "d", "e"].map((id) => campaign({ id, rounds: [{ s: day("2027-02-04"), e: day("2027-02-04") }] })),
  ];

  it("draws twelve months, dimming months with no campaigns", () => {
    render(<YearView year={2027} today={day("2027-02-03")} list={[]} onDay={jest.fn()} />);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(12);
    expect(document.querySelectorAll(".hcal-ym.is-off")).toHaveLength(12);
    expect(screen.getAllByRole("button")).toHaveLength(365);
  });

  it("shades each day by how many campaigns run on it", () => {
    render(<YearView year={2027} today={day("2027-02-03")} list={list} onDay={jest.fn()} />);
    const shade = (d) => screen.getByRole("button", { name: new RegExp(`^${d} February:`) }).className;
    expect(shade(1)).toContain("l1");
    expect(shade(3)).toContain("l2");
    expect(shade(3)).toContain("is-today");
    expect(shade(4)).toContain("l4");
    expect(shade(6)).toContain("l0");
    expect(screen.getByRole("button", { name: "6 February: SHCC_NO_CAMPAIGNS" })).not.toHaveAttribute("title");
  });

  it("opens a day", () => {
    const onDay = jest.fn();
    render(<YearView year={2027} today={day("2027-02-03")} list={list} onDay={onDay} />);
    fireEvent.click(screen.getByRole("button", { name: /^4 February:/ }));
    expect(onDay).toHaveBeenCalledWith(day("2027-02-04"));
  });
});
