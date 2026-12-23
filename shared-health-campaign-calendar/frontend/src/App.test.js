import { act, render, screen } from "@testing-library/react";

jest.mock("./telemetry", () => ({
  track: jest.fn(),
  setConsent: jest.fn(),
  needsConsentDecision: () => false,
  usePageTracking: jest.fn(),
  EVENTS: jest.requireActual("./telemetry/events").EVENTS,
}));

// Every page has its own tests; here each one only names itself and what the route asked for.
const page = (name) => {
  const { useParams } = jest.requireActual("react-router-dom");
  const Page = () => {
    const params = Object.values(useParams()).filter(Boolean);
    return <h1>{[name, ...params].join(":")}</h1>;
  };
  return { __esModule: true, default: Page };
};
jest.mock("./features/calendar-view/HomePage", () => page("HOME"));
jest.mock("./features/calendar-view/CalendarPage", () => page("CALENDAR"));
jest.mock("./features/console/SignInPage", () => page("SIGN_IN"));
jest.mock("./features/console/StartCampaignPage", () => page("ADD"));
jest.mock("./features/console/ConsoleHome", () => page("MY_HOME"));
jest.mock("./features/console/MyCampaignsPage", () => page("MY_CAMPAIGNS"));
jest.mock("./features/console/AddCampaignPage", () => page("MY_ADD"));
jest.mock("./features/console/ProfilePage", () => page("MY_PROFILE"));
jest.mock("./features/console/ConsoleShell", () => {
  const { Outlet } = jest.requireActual("react-router-dom");
  return { __esModule: true, default: () => <Outlet /> };
});

const App = require("./App").default;

const openAt = async (path) => {
  window.history.pushState({}, "", path);
  await act(async () => {
    render(<App />);
  });
};

describe("App routing", () => {
  it.each([
    ["/", "HOME"],
    ["/all", "CALENDAR"],
    ["/country/nigeria", "CALENDAR:nigeria"],
    ["/campaigns/CMP-1", "CALENDAR:CMP-1"],
    ["/privacy", "SHCC_PRIVACY_TITLE"],
    ["/sign-in", "SIGN_IN"],
    ["/add", "ADD"],
    ["/my", "MY_HOME"],
    ["/my/campaigns", "MY_CAMPAIGNS"],
    ["/my/add", "MY_ADD"],
    ["/my/profile", "MY_PROFILE"],
  ])("%s opens %s", async (path, title) => {
    await openAt(path);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(title);
  });

  it("moves the old calendar address to the home page", async () => {
    await openAt("/calendar-view");
    await screen.findByText("HOME");
    expect(window.location.pathname).toBe("/");
  });

  it.each(["/nowhere", "/onboarding", "/my-campaigns"])("opens the globe page for the unknown address %s", async (path) => {
    await openAt(path);
    await screen.findByText("HOME");
    expect(window.location.pathname).toBe("/");
  });
});
