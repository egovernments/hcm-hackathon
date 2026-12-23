import { fireEvent, render, screen, within } from "@testing-library/react";
import DayView from "./DayView";
import { campaign, countryName, day } from "../../../../tests/features/calendar-view/fixtures";

const today = day("2027-02-03");
const show = (props) => render(<DayView day={today} today={today} countryName={countryName} onOpen={jest.fn()} onDay={jest.fn()} {...props} />);

describe("DayView", () => {
  it("titles the day as today, and counts its campaigns", () => {
    show({ list: [campaign()] });
    const h = screen.getByRole("heading", { level: 2 });
    expect(h).toHaveTextContent(/^SHCC_TODAY_DATE/);
    expect(within(h).getByLabelText("SHCC_N_CAMPAIGNS_ONE")).toHaveTextContent("1");
  });

  it("titles another day by its date", () => {
    show({ day: today + 1, list: [] });
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveTextContent("SHCC_TODAY_DATE");
  });

  it("shows one card per running campaign: its kind, where, which day of it, and its round", () => {
    const onOpen = jest.fn();
    const list = [
      campaign({ id: "a", intervention: "Polio vaccination" }),
      campaign({
        id: "b",
        intervention: "",
        name: "Bed nets",
        countryKey: "",
        source: "dhis2",
        rounds: [
          { s: day("2027-01-01"), e: day("2027-01-02") },
          { s: day("2027-02-03"), e: day("2027-02-03") },
        ],
      }),
      campaign({ id: "later", rounds: [{ s: day("2027-03-01"), e: day("2027-03-02") }] }),
    ];
    show({ list, onOpen });
    const cards = screen.getAllByRole("button");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent("Polio vaccination");
    expect(cards[0]).toHaveTextContent("Nigeria · SHCC_DAY_N_OF");
    expect(cards[0]).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(cards[1]).toHaveTextContent("Bed nets");
    expect(cards[1]).toHaveTextContent("SHCC_COUNTRY_NOT_GIVEN · SHCC_ONE_DAY · SHCC_ROUND_N");
    fireEvent.click(cards[1]);
    expect(onOpen).toHaveBeenCalledWith("b", cards[1]);
  });

  it("with nothing running, links to the next day that has a campaign", () => {
    const onDay = jest.fn();
    show({ list: [campaign({ rounds: [{ s: day("2027-05-01"), e: day("2027-05-02") }] })], onDay });
    expect(screen.getByText("SHCC_NONE_ON_DAY")).toBeInTheDocument();
    expect(screen.getByText(/SHCC_NEXT_CAMPAIGN_ON/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(onDay).toHaveBeenCalledWith(day("2027-05-01"));
  });

  it("has nothing to go to when no campaign comes later", () => {
    show({ list: [] });
    expect(screen.queryByText(/SHCC_NEXT_CAMPAIGN_ON/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
