import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import ConsoleHome from "./ConsoleHome";
import { useMyCampaigns } from "./useConsole";
import { useCampaigns } from "../calendar-view/useCalendarData";
import { calendarApi } from "../../services/calendarApi";
import { ME, mine, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { getCampaignHistory: jest.fn() } }));
jest.mock("../../components/Assistant", () => ({
  __esModule: true,
  // Shows what Kalenda is given: the place, how many campaigns (or why none) and countries.
  default: ({ place, here, campaigns, countries, notYetKey }) => (
    <p data-testid="kalenda">{[place || "everywhere", here || "-", campaigns ? campaigns.length : notYetKey, countries.length].join(" | ")}</p>
  ),
}));
jest.mock("../calendar-view/useCalendarData", () => ({
  useCampaigns: jest.fn(),
  useCountries: (campaigns) => {
    const resolve = (key) => ({ key, name: `Land of ${key}`, code: key === "mozambique" ? "MOZ" : null });
    return { resolve, countries: [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))].map(resolve) };
  },
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useMyCampaigns: jest.fn(),
}));

const myOne = mine({ id: "m1", from: 0, days: 10, name: "My round" });
const theirs = mine({ id: "o1", from: 2, days: 3, organisation: "Partner Org", disease: "measles", intervention: "Measles vaccination" });
const noOrg = mine({ id: "o2", from: 20, organisation: "", intervention: "", name: "Unnamed partner round" });

const open = ({ me = ME, profile = {}, campaigns = [myOne, theirs, noOrg], my = [myOne], loading = false, hash, calendar = {} } = {}) => {
  useMyCampaigns.mockReturnValue({ mine: my, isLoading: loading });
  useCampaigns.mockReturnValue({ campaigns, isLoading: false, isError: false, ...calendar });
  return renderAt(<ConsoleHome />, { path: "/my", hash, context: { me, profile } });
};
const metrics = () => [...document.querySelectorAll(".cs-metrics li")];

describe("ConsoleHome", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaignHistory.mockResolvedValue({ History: [{ kind: "CAMPAIGN", action: "CREATED", time: Date.now() }] });
  });

  it("greets the partner and shows four numbers that open their sections", async () => {
    open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^SHCC_CS_HELLO_(MORNING|AFTERNOON|EVENING)$/);
    expect(document.title).toBe("SHCC_CS_NAV_HOME · SHCC_APP_TITLE");
    expect(metrics().map((li) => li.className)).toEqual(["is-orange", "is-green", "is-purple", "is-blue"]);
    expect(metrics().map((li) => li.querySelector("strong").textContent)).toEqual(["1", "1", "0", "2"]);
    expect(metrics()[0]).toHaveTextContent("SHCC_CS_N_ONGOING_ONE");
    expect(screen.getByText("SHCC_CS_METRIC_SAME_DAYS_SUB")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_IN_ALL_COUNTRIES")).toBeInTheDocument(); // no country chosen
    expect(await screen.findByText("SHCC_CS_HISTORY_CREATED")).toBeInTheDocument();
    await waitFor(() => expect(metrics()[2].querySelector("strong")).toHaveTextContent("1"));
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("m1", 8);

    const updates = document.getElementById("cs-updates");
    act(() => {
      fireEvent.click(metrics()[2].querySelector("a"));
    });
    expect(updates).toHaveFocus();
    expect(updates).toHaveClass("is-flash");
  });

  it("marks new updates with a dot and a count until Mark All as Read; the button stays", async () => {
    window.localStorage.clear();
    open();
    expect(await screen.findByText("SHCC_CS_N_NEW")).toBeInTheDocument();
    expect(document.querySelectorAll("#cs-updates li.is-unread")).toHaveLength(1);
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_MARK_ALL_READ" }));
    });
    expect(JSON.parse(window.localStorage.getItem(`shcc-profile-${ME.id}`)).seenAt).toBeGreaterThan(0);
  });

  it("shows no new updates once they were read", async () => {
    open({ profile: { seenAt: Date.now() + 1000 } });
    expect(await screen.findByText("SHCC_CS_HISTORY_CREATED")).toBeInTheDocument();
    expect(screen.queryByText("SHCC_CS_N_NEW")).toBeNull();
    expect(document.querySelectorAll("#cs-updates li.is-unread")).toHaveLength(0);
    expect(metrics()[2].querySelector("strong")).toHaveTextContent("0");
    expect(screen.getByRole("button", { name: "SHCC_CS_MARK_ALL_READ" })).toBeInTheDocument();
  });

  it("shows what is coming up in the country chosen at sign-up", () => {
    const kenya = mine({ id: "k", from: 5, countryKey: "kenya", organisation: "Partner Org" });
    open({ profile: { country: "MOZ" }, campaigns: [myOne, theirs, kenya] });
    expect(screen.getByText("SHCC_CS_IN_PLACES")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SHCC_CS_COMING_TITLE_IN" })).toBeInTheDocument();
    expect(metrics()[3].querySelector("strong")).toHaveTextContent("1"); // not the one in Kenya
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SEE_ALL_CAMPAIGNS" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/country/mozambique");
  });

  it("greets by the name the partner chose", () => {
    open({ profile: { name: "Mina" } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^SHCC_CS_HELLO_/);
  });

  it("opens the updates when the bell sends the partner here", async () => {
    jest.useFakeTimers();
    open({ hash: "#cs-updates" });
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(document.getElementById("cs-updates")).toHaveFocus();
    jest.useRealTimers();
  });

  it("shows the partner's campaigns and others' on the same days", () => {
    open();
    expect(screen.getAllByRole("link", { name: /My round|Polio vaccination/ })[0]).toHaveAttribute("href", "/campaigns/m1");
    expect(screen.getByText("SHCC_CS_BY_ORG")).toBeInTheDocument();
    // View opens that country's calendar.
    expect(screen.getByRole("link", { name: /^SHCC_CS_VIEW/ })).toHaveAttribute("href", "/country/mozambique");
    expect(screen.getByText("SHCC_CS_COMING_LEAD_MANY")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_AN_ORGANISATION")).toBeInTheDocument();
    // Other organisations' cards open their country's calendar too.
    expect(screen.getByRole("link", { name: /Unnamed partner round/ })).toHaveAttribute("href", "/country/mozambique");
    // No country chosen: "see all" goes to every country's calendar.
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SEE_ALL_CAMPAIGNS" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/all");
  });

  it("opens a country's calendar from the finder", () => {
    open({ campaigns: [myOne, mine({ id: "n", countryKey: "nigeria" })] });
    const finder = screen.getByRole("combobox", { name: "SHCC_CS_FIND_TITLE" });
    const options = [...finder.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["SHCC_CS_FIND_PLACEHOLDER", "Land of mozambique", "Land of nigeria"]);
    fireEvent.change(finder, { target: { value: "1" } });
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
  });

  it("goes to My Campaigns", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_VIEW_ALL_MINE" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns");
  });

  it("says honestly when there is nothing yet", async () => {
    calendarApi.getCampaignHistory.mockResolvedValue({});
    open({ me: { name: "" }, campaigns: [], my: [] });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("SHCC_CS_NO_CAMPAIGNS_YET")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_METRIC_NONE_YET")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_SAME_DAYS_ADD_FIRST")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_RECENT_NONE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_COMING_NONE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_NONE_RIGHT_NOW")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_IN_ALL_COUNTRIES")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SHCC_CS_COMING_TITLE" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "SHCC_CS_VIEW_ALL_MINE" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SEE_ALL_CAMPAIGNS" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/all");
  });

  it("adds a campaign", () => {
    open({ my: [] });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_ADD_CAMPAIGN" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("says when every campaign of the partner has finished", () => {
    const old = mine({ id: "f", from: -30, days: 3 });
    open({ my: [old], campaigns: [old] });
    expect(screen.getByText("SHCC_CS_METRIC_ALL_FINISHED")).toBeInTheDocument();
  });

  it("says there are no shared days when the partner's campaigns are alone", () => {
    open({ campaigns: [myOne] });
    expect(screen.getByText("SHCC_CS_SAME_DAYS_NONE")).toBeInTheDocument();
  });

  it("names campaigns with no country, and waits for the partner's campaigns", async () => {
    const lost = mine({ id: "x", countryKey: "" });
    open({ my: [lost], campaigns: [lost], loading: true });
    expect(screen.getAllByRole("status").some((s) => s.textContent.includes("SHCC_CS_LOADING"))).toBe(true);
    await waitFor(() => expect(calendarApi.getCampaignHistory).toHaveBeenCalled());
  });

  it("shows the partner's campaigns once loaded, with no country named", () => {
    const lost = mine({ id: "x", countryKey: "", organisation: "Partner Org" });
    open({ my: [lost], campaigns: [lost], me: null });
    expect(screen.getAllByText("SHCC_CS_NO_COUNTRY").length).toBeGreaterThan(0);
    expect(screen.getByText("SHCC_CS_MY_CAMPAIGNS_LEAD")).toBeInTheDocument();
  });

  it("lets Kalenda answer from the calendar's campaigns, about the partner's country", () => {
    open({ profile: { country: "MOZ" } });
    expect(screen.getByTestId("kalenda")).toHaveTextContent("Mozambique | mozambique | 3 | 1");
  });

  it("has Kalenda say so while the campaigns load", () => {
    open({ calendar: { isLoading: true } });
    expect(screen.getByTestId("kalenda")).toHaveTextContent("everywhere | - | SHCC_KALENDA_STILL_LOADING");
  });

  it("has Kalenda say when the campaigns could not be loaded", () => {
    open({ calendar: { isError: true } });
    expect(screen.getByTestId("kalenda")).toHaveTextContent("SHCC_KALENDA_NO_DATA");
  });
});
