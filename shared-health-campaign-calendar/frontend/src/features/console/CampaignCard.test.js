import { render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import CampaignCard, { titleOf, useTiming } from "./CampaignCard";
import { todayDay } from "../calendar-view/dates";
import { mine } from "../../../tests/features/console/helpers";

const today = todayDay();

describe("CampaignCard", () => {
  it("names a campaign by its intervention, else its name", () => {
    expect(titleOf({ intervention: "Polio vaccination", name: "Round 1" })).toBe("Polio vaccination");
    expect(titleOf({ intervention: "", name: "Round 1" })).toBe("Round 1");
  });

  it("says when a campaign runs", () => {
    const { result } = renderHook(() => useTiming());
    const timing = result.current;
    expect(timing(today - 9, today - 1, today)).toBe("SHCC_STATUS_COMPLETED");
    expect(timing(today - 1, today + 1, today)).toBe("SHCC_CS_RUNNING_NOW");
    expect(timing(today + 1, today + 2, today)).toBe("SHCC_CS_STARTS_IN_DAYS_ONE");
    expect(timing(today + 14, today + 20, today)).toBe("SHCC_CS_STARTS_IN_DAYS_MANY");
    expect(timing(today + 30, today + 40, today)).toBe("SHCC_CS_STARTS_IN_WEEKS_MANY");
    expect(timing(today + 90, today + 99, today)).toBe("SHCC_CS_STARTS_IN_MONTHS_MANY");
  });

  it("links to the campaign with its disease, place and dates", () => {
    render(
      <MemoryRouter>
        <CampaignCard c={mine({ from: -1 })} to="/my/campaigns" where="Mozambique" sub="Helping Hands" today={today} />
      </MemoryRouter>
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/my/campaigns");
    expect(link).toHaveTextContent("Polio vaccination");
    expect(link).toHaveTextContent("Mozambique");
    expect(link).toHaveTextContent("Helping Hands");
    expect(screen.getByText("SHCC_CS_RUNNING_NOW")).toHaveClass("is-live");
  });

  it("leaves out the extra line when there is none", () => {
    const { container } = render(
      <MemoryRouter>
        <CampaignCard c={mine()} to="/x" where="Mozambique" today={today} />
      </MemoryRouter>
    );
    expect(container.querySelector(".cs-camp-sub")).toBeNull();
    expect(container.querySelector(".is-live")).toBeNull();
  });
});
