import { fireEvent, render, screen } from "@testing-library/react";
import ItemCard from "./ItemCard";
import { campaign } from "../../../../tests/features/calendar-view/fixtures";

describe("ItemCard", () => {
  it("names the campaign, who runs it, the line under it and its status, and opens it", () => {
    const onOpen = jest.fn();
    render(<ItemCard c={campaign()} title="nOPV2" meta="Kano, Nigeria" tone="live" onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: "nOPV2, Org A, Kano, Nigeria, SHCC_STATUS_ONGOING" });
    expect(card).toHaveClass("is-live");
    expect(card.querySelector(".hcal-ic-tag.is-live")).toHaveTextContent("SHCC_STATUS_ONGOING");
    expect(card.querySelector(".hcal-ic-tag.is-live i")).toBeInTheDocument();
    expect(card.tagName).toBe("BUTTON");
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith("c1", card);
  });

  it("marks a finished campaign without the live dot, and names an unknown organisation", () => {
    render(<ItemCard c={campaign({ organisation: "", source: "dhis2" })} title="nOPV2" meta="" tone="done" onOpen={jest.fn()} />);
    const card = screen.getByRole("button", { name: /SHCC_ORG_UNKNOWN, , SHCC_STATUS_COMPLETED$/ });
    expect(card.querySelector(".hcal-ic-tag.is-done")).toHaveTextContent("SHCC_STATUS_COMPLETED");
    expect(card.querySelector(".hcal-ic-tag i")).not.toBeInTheDocument();
    expect(card.querySelector(".hcal-logo")).toHaveTextContent("?");
  });

  it("shows an HCM Console campaign with no organisation as DIGIT HCM, with the DIGIT logo", () => {
    render(<ItemCard c={campaign({ organisation: "", source: "hcm" })} title="nOPV2" meta="" tone="live" onOpen={jest.fn()} />);
    const card = screen.getByRole("button", { name: /^nOPV2, SHCC_ORG_DIGIT_HCM,/ });
    const badge = card.querySelector(".hcal-logo--digit");
    expect(badge.querySelector("img")).toHaveAttribute("src", expect.stringContaining("digit-logo.png"));
    expect(badge).not.toHaveTextContent("?");
  });
});
