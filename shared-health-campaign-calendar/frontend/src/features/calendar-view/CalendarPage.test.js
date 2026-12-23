import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { campaign, day } from "../../../tests/features/calendar-view/fixtures";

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
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => track.mockClear());

describe("CalendarPage", () => {
  it("shows one country's campaigns, organisations and what runs today", () => {
    openAt("/country/nigeria");
    const h1 = screen.getByRole("heading", { level: 1, name: "Nigeria" });
    expect(h1).toHaveFocus();
    expect(document.title).toBe("Nigeria · SHCC_APP_TITLE");
    const stats = screen.getByRole("list", { name: "SHCC_SUMMARY" });
    expect(stats).toHaveTextContent("SHCC_N_CAMPAIGNS_MANY");
    expect(stats).toHaveTextContent("SHCC_N_ORGANISATIONS_MANY");
    expect(stats).toHaveTextContent("SHCC_N_RUNNING_TODAY_ONE");
    expect(screen.queryByRole("combobox", { name: "SHCC_FILTER_COUNTRY" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "SHCC_CHANGE_COUNTRY" })).toHaveValue("2");
  });

  it("shows every country's campaigns on the all-countries page, with the country filter", () => {
    openAt("/all");
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_ALL_COUNTRIES_TITLE" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "SHCC_SUMMARY" })).toHaveTextContent("SHCC_N_COUNTRIES_MANY");
    expect(screen.getByRole("combobox", { name: "SHCC_FILTER_COUNTRY" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "SHCC_CHANGE_COUNTRY" })).toHaveValue("0");
  });

  it("switches country from the header, records it, and goes to all countries", () => {
    openAt("/country/nigeria");
    const box = screen.getByRole("combobox", { name: "SHCC_CHANGE_COUNTRY" });
    fireEvent.change(box, { target: { value: "1" } });
    expect(track).toHaveBeenCalledWith(EVENTS.COUNTRY_SELECTED, { country_code: "chad" });
    expect(screen.getByTestId("where")).toHaveTextContent("/country/chad");
    track.mockClear();
    fireEvent.change(screen.getByRole("combobox", { name: "SHCC_CHANGE_COUNTRY" }), { target: { value: "0" } });
    expect(track).not.toHaveBeenCalled();
    expect(screen.getByTestId("where")).toHaveTextContent("/all");
  });

  it("says when a country has no campaigns, and goes back home", () => {
    openAt("/country/atlantis");
    expect(screen.getByRole("heading", { level: 1, name: "Atlantis" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_NONE_IN_COUNTRY")).toBeInTheDocument();
    const back = screen.getByRole("button", { name: "CS_COMMON_BACK" });
    expect(back).toHaveTextContent("SHCC_BACK");
    fireEvent.click(back);
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  it("opens the campaign the address names", () => {
    openAt("/campaigns/c2");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
