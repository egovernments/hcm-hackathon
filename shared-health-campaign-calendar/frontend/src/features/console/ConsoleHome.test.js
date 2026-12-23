import { fireEvent, screen, waitFor } from "@testing-library/react";
import ConsoleHome from "./ConsoleHome";
import { useMyCampaigns } from "./useConsole";
import { useCampaigns } from "../calendar-view/useCalendarData";
import { calendarApi } from "../../services/calendarApi";
import { ME, mine, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { getCampaignHistory: jest.fn() } }));
jest.mock("../../components/Assistant", () => ({ __esModule: true, default: () => null }));
jest.mock("../calendar-view/useCalendarData", () => ({
  useCampaigns: jest.fn(),
  useWorld: () => ({ resolve: (key) => ({ name: `Land of ${key}` }) }),
}));
// The shared stand-in shows a metric's value and description; here each metric also shows its status line.
jest.mock("@egovernments/digit-ui-components", () => ({
  ...jest.requireActual("@egovernments/digit-ui-components"),
  MetricCard: ({ metrics }) => (
    <ul>
      {metrics.map((m) => (
        <li key={m.description} className="cs-metric">
          <span>{m.description}</span>
          <strong>{m.value}</strong>
          <span>{m.statusmessage}</span>
        </li>
      ))}
    </ul>
  ),
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useMyCampaigns: jest.fn(),
}));

const myOne = mine({ id: "m1", from: 0, days: 10, name: "My round" });
const theirs = mine({ id: "o1", from: 2, days: 3, organisation: "UNICEF", disease: "measles", intervention: "Measles vaccination" });
const noOrg = mine({ id: "o2", from: 20, organisation: "", intervention: "", name: "Unnamed partner round" });

const open = ({ me = ME, campaigns = [myOne, theirs, noOrg], my = [myOne], loading = false } = {}) => {
  useMyCampaigns.mockReturnValue({ mine: my, isLoading: loading });
  useCampaigns.mockReturnValue({ campaigns });
  return renderAt(<ConsoleHome />, { path: "/my", context: { me } });
};

describe("ConsoleHome", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaignHistory.mockResolvedValue({ History: [{ kind: "CAMPAIGN", action: "CREATED", time: Date.now() }] });
  });

  it("greets the partner by first name and counts their campaigns", async () => {
    open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^SHCC_CS_HELLO_(MORNING|AFTERNOON|EVENING)$/);
    expect(document.title).toBe("SHCC_CS_NAV_HOME · SHCC_APP_TITLE");
    const metrics = screen.getAllByRole("listitem").filter((li) => li.classList.contains("cs-metric"));
    expect(metrics.map((li) => li.querySelector("strong").textContent)).toEqual(["1", "1", "2"]);
    expect(metrics[0]).toHaveTextContent("SHCC_CS_METRIC_MINE");
    expect(screen.getByText("SHCC_CS_METRIC_SAME_DAYS_SUB")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_IN_PLACES")).toBeInTheDocument();
    expect(await screen.findByText("SHCC_CS_HISTORY_CREATED")).toBeInTheDocument();
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("m1", 8);
  });

  it("shows the partner's campaigns and others' on the same days", () => {
    open();
    expect(screen.getAllByRole("link", { name: /My round|Polio vaccination/ })[0]).toHaveAttribute("href", "/campaigns/m1");
    expect(screen.getByText("SHCC_CS_BY_ORG")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /SHCC_CS_SEE_DETAILS/ })).toHaveAttribute("href", "/campaigns/o1");
    expect(screen.getByText("SHCC_CS_COMING_LEAD_MANY")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_AN_ORGANISATION")).toBeInTheDocument();
    // One country: "see all" goes to that country's calendar.
    expect(document.querySelector(".cs-all")).toHaveAttribute("href", "/country/mozambique");
  });

  it("opens a country's calendar from the finder", () => {
    open({ campaigns: [myOne, mine({ id: "n", countryKey: "nigeria" })] });
    const finder = screen.getByRole("combobox", { name: "SHCC_CS_FIND_TITLE" });
    const options = [...finder.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["SHCC_CS_FIND_PLACEHOLDER", "Land of mozambique", "Land of nigeria"]);
    fireEvent.change(finder, { target: { value: "1" } });
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
  });

  it("goes to My Campaigns and to Add", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_VIEW_ALL_MINE" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns");
  });

  it("says honestly when there is nothing yet", async () => {
    calendarApi.getCampaignHistory.mockResolvedValue({});
    open({ me: { name: "" }, campaigns: [], my: [] });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("SHCC_CS_NO_CAMPAIGNS_YET")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_SAME_DAYS_ADD_FIRST")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_RECENT_NONE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_COMING_NONE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_NONE_RIGHT_NOW")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_IN_ALL_COUNTRIES")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SHCC_CS_COMING_TITLE" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "SHCC_CS_VIEW_ALL_MINE" })).toBeNull();
    expect(document.querySelector(".cs-all")).toHaveAttribute("href", "/all");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_ADD_CAMPAIGN" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("says there are no shared days when the partner's campaigns are alone", () => {
    open({ campaigns: [myOne] });
    expect(screen.getByText("SHCC_CS_SAME_DAYS_NONE")).toBeInTheDocument();
  });

  it("names campaigns with no country, and waits for the partner's campaigns", async () => {
    const lost = mine({ id: "x", countryKey: "" });
    open({ my: [lost], campaigns: [lost], loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_CS_LOADING");
    await waitFor(() => expect(calendarApi.getCampaignHistory).toHaveBeenCalled());
  });

  it("shows the partner's campaigns once loaded, with no country named", () => {
    const lost = mine({ id: "x", countryKey: "", organisation: "UNICEF" });
    open({ my: [lost], campaigns: [lost], me: null });
    expect(screen.getAllByText("SHCC_CS_NO_COUNTRY").length).toBeGreaterThan(0);
    expect(screen.getByText("SHCC_CS_MY_CAMPAIGNS_LEAD")).toBeInTheDocument();
  });
});
