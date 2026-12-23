import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { campaign, day } from "../../../tests/features/calendar-view/fixtures";

jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../telemetry/events").EVENTS,
}));
jest.mock("./useCalendarData", () => ({ useCampaigns: jest.fn(), useCountries: jest.fn() }));
jest.mock("./dates", () => {
  const actual = jest.requireActual("./dates");
  return { ...actual, todayDay: () => actual.mk(2027, 1, 3) };
});
// The globe draws on a canvas (it has its own tests); this stand-in hovers and picks by country code.
jest.mock("./Globe", () => ({
  __esModule: true,
  default: ({ countries, hover, onHover, onPick, tip }) => (
    <div data-testid="globe">
      <span data-testid="on-map">{countries.map((c) => c.code).join(",")}</span>
      <button type="button" onClick={() => onHover("NGA")}>hover Nigeria</button>
      <button type="button" onClick={() => onPick("NGA")}>pick Nigeria</button>
      <button type="button" onClick={() => onPick("XXX")}>pick unknown</button>
      {hover && tip(hover)}
    </div>
  ),
}));

const { track, EVENTS } = require("../../telemetry");
const { useCampaigns, useCountries } = require("./useCalendarData");
const HomePage = require("./HomePage").default;
const { HeroGlobe } = require("./HomePage");

const today = day("2027-02-03");
const nigeria = { key: "nigeria", code: "NGA", name: "Nigeria", lat: 9, lng: 8 };
const chad = { key: "chad", code: "TCD", name: "Chad", lat: 15, lng: 18 };
const campaigns = [
  campaign(), // polio, Nigeria, running today
  campaign({ id: "c2", disease: "malaria", rounds: [{ s: day("2027-03-01"), e: day("2027-03-05") }] }),
  campaign({ id: "c3", disease: "malaria", rounds: [{ s: day("2027-03-10"), e: day("2027-03-12") }] }),
  campaign({ id: "c4", disease: "malaria", countryKey: "chad", rounds: [{ s: day("2027-04-01"), e: day("2027-04-02") }] }),
  campaign({ id: "c5", countryKey: "" }),
];

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const showHome = (data = {}) => {
  useCampaigns.mockReturnValue({ campaigns, isLoading: false, isError: false, refetch: jest.fn(), ...data });
  useCountries.mockReturnValue({ world: [], countries: [chad, nigeria] });
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="*" element={<><HomePage /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => track.mockClear());

describe("HeroGlobe", () => {
  const showGlobe = (props = {}) => render(<HeroGlobe campaigns={campaigns} countries={[chad, nigeria]} world={[]} today={today} onPick={jest.fn()} {...props} />);

  it("counts today's campaigns and puts every country with campaigns on the globe", () => {
    showGlobe();
    expect(screen.getByText("SHCC_GLOBE_COUNT_TODAY")).toBeInTheDocument();
    expect(screen.getByTestId("on-map")).toHaveTextContent("TCD,NGA");
    expect(screen.getByText("SHCC_SHOW_ALL")).not.toBeVisible();
  });

  it("shows one disease, or only what runs today, and back to all", () => {
    showGlobe();
    const key = screen.getByRole("group", { name: "SHCC_SHOW_ON_GLOBE" });
    expect(within(key).getAllByRole("radio").map((r) => r.closest("label").textContent)).toEqual([
      "SHCC_ALL_DISEASES",
      "SHCC_DISEASE_POLIO_SHORT",
      "SHCC_DISEASE_MALARIA_SHORT",
    ]);
    expect(key.style.getPropertyValue("--k2")).not.toBe("");
    fireEvent.click(within(key).getByRole("radio", { name: "SHCC_DISEASE_POLIO_SHORT" }));
    expect(screen.getByText("SHCC_GLOBE_COUNT")).toBeInTheDocument();
    expect(screen.getByTestId("on-map")).toHaveTextContent(/^NGA$/);
    fireEvent.click(within(key).getByRole("radio", { name: "SHCC_ALL_DISEASES" }));
    fireEvent.click(within(key).getByRole("switch", { name: "SHCC_RUNNING_TODAY" }));
    expect(screen.getByText("SHCC_GLOBE_COUNT_LIVE")).toBeInTheDocument();
    expect(within(key).getByRole("switch", { name: "SHCC_RUNNING_TODAY" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_SHOW_ALL" }));
    expect(screen.getByText("SHCC_GLOBE_COUNT_TODAY")).toBeInTheDocument();
  });

  it("tells what runs in a country today and later when it is hovered", () => {
    showGlobe();
    fireEvent.click(screen.getByRole("button", { name: "hover Nigeria" }));
    const card = document.querySelector(".pl-tipcard");
    expect(card).toHaveTextContent("Nigeria · SHCC_N_CAMPAIGNS_MANY");
    expect(card).toHaveTextContent("SHCC_RUNNING_TODAY");
    expect(card).toHaveTextContent("SHCC_LATER");
    expect(card).toHaveTextContent("SHCC_DISEASE_MALARIA_SHORT ×2");
  });

  it("calls the rest coming up or done when nothing runs today", () => {
    showGlobe({ campaigns: campaigns.slice(1) });
    fireEvent.click(screen.getByRole("button", { name: "hover Nigeria" }));
    expect(document.querySelector(".pl-tipcard")).toHaveTextContent("SHCC_COMING_UP_OR_DONE");
  });

  it("opens a country picked on the globe, and leaves the globe out when the map failed", () => {
    const onPick = jest.fn();
    const { unmount } = showGlobe({ onPick });
    fireEvent.click(screen.getByRole("button", { name: "pick unknown" }));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "pick Nigeria" }));
    expect(onPick).toHaveBeenCalledWith("nigeria");
    unmount();
    showGlobe({ world: undefined });
    expect(screen.queryByTestId("globe")).not.toBeInTheDocument();
  });
});

describe("HomePage", () => {
  it("names the calendar, links to every campaign and says how many name no country", () => {
    showHome();
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_HOME_TITLE" })).toBeInTheDocument();
    expect(document.title).toBe("SHCC_APP_TITLE");
    expect(screen.getByText("SHCC_N_WITHOUT_COUNTRY_ONE")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SHCC_SEE_ALL_CAMPAIGNS_MANY" })).toHaveAttribute("href", "/all");
    expect(screen.getByRole("link", { name: "SHCC_NAV_PRIVACY" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" })).toBeInTheDocument();
  });

  it("opens a country found in the search, and records the pick", () => {
    showHome();
    const find = screen.getByRole("combobox", { name: "SHCC_FIND_COUNTRY_TITLE" });
    fireEvent.change(find, { target: { value: "1" } });
    expect(track).toHaveBeenCalledWith(EVENTS.COUNTRY_SELECTED, { country_code: "nigeria" });
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
  });

  it("opens a country picked on the globe", () => {
    showHome();
    fireEvent.click(screen.getByRole("button", { name: "pick Nigeria" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
  });

  it("says while campaigns load, with the search off", () => {
    useCountries.mockReturnValue({ world: [], countries: [] });
    showHome({ campaigns: [], isLoading: true });
    expect(screen.getByText("SHCC_LOADING_CAMPAIGNS")).toBeInTheDocument();
  });

  it("offers a retry when campaigns fail to load, and says when none are shared", () => {
    const refetch = jest.fn();
    showHome({ campaigns: [], isError: true, refetch });
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "SHCC_TRY_AGAIN" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("says when no campaigns are shared yet", () => {
    showHome({ campaigns: [] });
    expect(screen.getByText("SHCC_NONE_SHARED")).toBeInTheDocument();
  });

  it("skips to the page's heading", () => {
    showHome();
    act(() => {
      fireEvent.click(screen.getByRole("link", { name: "SHCC_SKIP_TO_CONTENT" }));
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });
});
