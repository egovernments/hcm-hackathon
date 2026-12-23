import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { campaign, day } from "../../../tests/features/calendar-view/fixtures";

// The state and district filter reads the area list: it has its own tests.
jest.mock("./PlaceFilter", () => ({ __esModule: true, default: () => null, usePlaceIds: jest.fn(() => ({ ids: null, loading: false, failed: false })) }));
jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../telemetry/events").EVENTS,
}));
jest.mock("./useCalendarData", () => ({
  useCampaigns: jest.fn(),
  useOverlaps: jest.fn(() => new Map()),
  useCountries: jest.fn(),
  useCampaignAreas: () => ({ areas: [], isLoading: false }),
}));
jest.mock("./dates", () => {
  const actual = jest.requireActual("./dates");
  return { ...actual, todayDay: () => actual.mk(2027, 1, 3) };
});

const { track, EVENTS } = require("../../telemetry");
const { useCampaigns, useCountries } = require("./useCalendarData");
const CalendarPage = require("./CalendarPage").default;

const nigeria = { key: "nigeria", code: "NGA", name: "Nigeria" };
const chad = { key: "chad", code: "TCD", name: "Chad" };
const campaigns = [
  campaign(),
  campaign({ id: "c2", organisation: "Org B", rounds: [{ s: day("2027-03-01"), e: day("2027-03-02") }] }),
  campaign({ id: "c3", countryKey: "chad" }),
];

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const openAt = (path) => {
  useCampaigns.mockReturnValue({ campaigns, isLoading: false, isError: false, refetch: jest.fn(), sample: false });
  useCountries.mockReturnValue({
    countries: [chad, nigeria],
    countryName: (k) => ({ nigeria: "Nigeria", chad: "Chad" })[k] || "SHCC_COUNTRY_NOT_GIVEN",
    resolve: (k) => ({ nigeria, chad })[k] || { key: k, name: "Atlantis" },
  });
  window.scrollTo = jest.fn();
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/country/:countryKey" element={<><CalendarPage /><Where /></>} />
        <Route path="/all" element={<><CalendarPage /><Where /></>} />
        <Route path="/campaigns/:campaignId" element={<><CalendarPage /><Where /></>} />
        <Route path="/" element={<Where />} />
        <Route path="/my/*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => track.mockClear());

describe("CalendarPage", () => {
  it("shows one country's campaigns and what runs today, with the country picked in the filter", () => {
    openAt("/country/nigeria");
    const h1 = screen.getByRole("heading", { level: 1, name: "Nigeria" });
    expect(h1).toHaveFocus();
    expect(document.title).toBe("Nigeria · SHCC_APP_TITLE");
    const stats = screen.getByRole("list", { name: "SHCC_SUMMARY" });
    expect(within(stats).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["SHCC_N_CAMPAIGNS_MANY", "SHCC_N_RUNNING_TODAY_ONE"]);
    const countries = screen.getByRole("group", { name: "SHCC_FILTER_COUNTRY" });
    expect(within(countries).getByRole("checkbox", { name: "Nigeria" })).toBeChecked();
    // As in the prototype, the header has no country switch.
    expect(within(screen.getByRole("banner")).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows every country's campaigns on the all-countries page, with how many countries", () => {
    openAt("/all");
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_ALL_COUNTRIES_TITLE" })).toBeInTheDocument();
    const stats = screen.getByRole("list", { name: "SHCC_SUMMARY" });
    expect(within(stats).getAllByRole("listitem")).toHaveLength(3);
    expect(stats).toHaveTextContent("SHCC_N_COUNTRIES_MANY");
    expect(within(screen.getByRole("group", { name: "SHCC_FILTER_COUNTRY" })).getAllByRole("checkbox").some((b) => b.checked)).toBe(false);
  });

  it("opens more countries together from the filter, records each new one, and goes to all countries when none is left", () => {
    openAt("/country/nigeria");
    const box = () => screen.getByRole("group", { name: "SHCC_FILTER_COUNTRY" });
    const chadBox = within(box()).getByRole("checkbox", { name: "Chad" });
    chadBox.focus();
    fireEvent.click(chadBox);
    expect(track).toHaveBeenCalledWith(EVENTS.COUNTRY_SELECTED, { country_code: "chad" });
    expect(track).not.toHaveBeenCalledWith(EVENTS.COUNTRY_SELECTED, { country_code: "nigeria" });
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria,chad");
    expect(screen.getByRole("heading", { level: 1, name: "Nigeria, Chad" })).toBeInTheDocument();
    // The filter keeps the focus: the heading is not focused again.
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
    expect(within(box()).getByRole("checkbox", { name: "Chad" })).toHaveFocus();
    fireEvent.click(within(box()).getByRole("checkbox", { name: "Nigeria" }));
    fireEvent.click(within(box()).getByRole("checkbox", { name: "Chad" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/all");
  });

  it("says when a country has no campaigns, keeps it picked in the filter, and goes back home", () => {
    openAt("/country/atlantis");
    expect(screen.getByRole("heading", { level: 1, name: "Atlantis" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_NONE_IN_COUNTRY")).toBeInTheDocument();
    // Listed although it has no campaigns, so the filter does not drop it and send the page to all countries.
    const countries = screen.getByRole("group", { name: "SHCC_FILTER_COUNTRY" });
    expect(within(countries).getAllByRole("checkbox").map((b) => b.getAttribute("aria-label") || b.closest("label")?.textContent)).toEqual(["Atlantis", "Chad", "Nigeria"]);
    expect(within(countries).getByRole("checkbox", { name: "Atlantis" })).toBeChecked();
    expect(screen.getByTestId("where")).toHaveTextContent("/country/atlantis");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  describe("Back for a signed-in partner", () => {
    beforeEach(() => window.sessionStorage.setItem("shcc-partner-token", "token"));
    afterEach(() => window.sessionStorage.clear());

    it("returns to the console page they came from", () => {
      window.sessionStorage.setItem("shcc-prev", "/my/campaigns");
      openAt("/country/nigeria");
      fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
      expect(screen.getByTestId("where")).toHaveTextContent(/^\/my\/campaigns$/);
    });

    it("goes to Home, never the public globe, when they came from a public page", () => {
      window.sessionStorage.setItem("shcc-prev", "/");
      openAt("/country/nigeria");
      fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
      expect(screen.getByTestId("where")).toHaveTextContent(/^\/my$/);
    });
  });

  it("opens the campaign the address names", () => {
    openAt("/campaigns/c2");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("opens a campaign passed by the link on a country page (My Campaigns' See It on the Calendar)", () => {
    openAt({ pathname: "/country/nigeria", state: { openId: "c2" } });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
  });
});
