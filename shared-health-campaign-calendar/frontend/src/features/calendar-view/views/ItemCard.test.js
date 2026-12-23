import { fireEvent, render, screen } from "@testing-library/react";
import ItemCard from "./ItemCard";
import { campaign } from "../../../../tests/features/calendar-view/fixtures";

describe("ItemCard", () => {
  it("names the campaign, who runs it, the line under it and its status, and opens it", () => {
    const onOpen = jest.fn();
    render(<ItemCard c={campaign()} title="nOPV2" meta="Kano, Nigeria" tone="live" onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: "nOPV2, Org A, Kano, Nigeria, SHCC_STATUS_ONGOING" });
    expect(card).toHaveClass("is-live");
    expect(card.querySelector('[data-type="success"]')).toHaveTextContent("SHCC_STATUS_ONGOING");
    fireEvent.keyDown(card, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith("c1", card);
  });

  it("marks a finished campaign without the live dot, and names an unknown organisation", () => {
    render(<ItemCard c={campaign({ organisation: "" })} title="nOPV2" meta="" tone="done" onOpen={jest.fn()} />);
    const card = screen.getByRole("button", { name: /SHCC_ORG_UNKNOWN, , SHCC_TONE_DONE$/ });
    expect(card.querySelector('[data-type="monochrome"]')).toHaveTextContent("SHCC_TONE_DONE");
  });
});
