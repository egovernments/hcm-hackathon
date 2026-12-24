import { fireEvent, render, screen } from "@testing-library/react";
import HoverCard from "./HoverCard";
import { campaign, countryName, day } from "../../../tests/features/calendar-view/fixtures";

const today = day("2027-02-03");

describe("HoverCard", () => {
  beforeEach(() => {
    window.innerWidth = 1000;
    window.innerHeight = 800;
  });

  it("shows the campaign's type, name, dates, country and source, without its boundaries", () => {
    render(<HoverCard c={campaign({ areas: ["Kano"] })} x={300} y={100} today={today} countryName={countryName} />);
    const card = screen.getByRole("tooltip");
    expect(card.querySelector("strong")).toHaveTextContent("nOPV2");
    expect(card).toHaveTextContent("SHCC_DISEASE_POLIO_SHORT · Polio NID");
    expect(card).toHaveTextContent("Nigeria");
    expect(card).not.toHaveTextContent("Kano");
    expect(card).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(card.style.top).toBe("116px");
  });

  it("shows the partner's logo, or the initials when it does not load", () => {
    const logo = "/campaign-calendar/v1/partners/u1/logo?v=1";
    render(<HoverCard c={campaign({ organisation: "Helping Hands", organisationLogo: logo })} x={10} y={100} today={today} countryName={countryName} />);
    const image = document.querySelector(".hcal-logo img");
    expect(image).toHaveAttribute("src", logo);
    fireEvent.error(image);
    expect(document.querySelector(".hcal-logo img")).toBeNull();
    expect(document.querySelector(".hcal-logo")).toHaveTextContent("HH");
  });

  it("says when a campaign starts or finished, and counts its rounds", () => {
    const rounds = [
      { s: day("2027-03-01"), e: day("2027-03-02") },
      { s: day("2027-04-01"), e: day("2027-04-02") },
    ];
    const { rerender } = render(<HoverCard c={campaign({ rounds })} x={10} y={100} today={today} countryName={countryName} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent("SHCC_STARTS_IN_N_DAYS_MANY");
    expect(screen.getByRole("tooltip")).toHaveTextContent("SHCC_N_ROUNDS_MANY");
    rerender(<HoverCard c={campaign()} x={10} y={100} today={day("2027-03-01")} countryName={countryName} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent("SHCC_STATUS_COMPLETED");
  });

  it("stays inside the window and opens upwards near the bottom", () => {
    render(<HoverCard c={campaign({ intervention: "" })} x={995} y={700} today={today} countryName={countryName} />);
    const card = screen.getByRole("tooltip");
    expect(card.style.left).toBe(`${1000 - 290 - 12}px`);
    expect(card.style.top).toBe("");
    expect(card.style.bottom).toBe("116px");
    expect(card.querySelector("strong")).toHaveTextContent("Polio NID");
    expect(card).not.toHaveTextContent("·");
  });
});
