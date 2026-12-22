import { act, render, screen } from "@testing-library/react";

jest.mock("../src/telemetry", () => ({
  track: jest.fn(),
  setConsent: jest.fn(),
  needsConsentDecision: () => false,
  usePageTracking: jest.fn(),
  EVENTS: jest.requireActual("../src/telemetry/events").EVENTS,
}));

// The calendar view has its own tests; here it only shows which campaign the route asked for.
jest.mock("../src/features/calendar-view/CalendarViewPage", () => {
  const { useParams } = jest.requireActual("react-router-dom");
  const CalendarViewPage = () => {
    const { campaignId } = useParams();
    return <h1>{`CALENDAR_VIEW${campaignId ? `:${campaignId}` : ""}`}</h1>;
  };
  return { __esModule: true, default: CalendarViewPage };
});

const App = require("../src/App").default;

const openAt = async (path) => {
  window.history.pushState({}, "", path);
  await act(async () => {
    render(<App />);
  });
};

describe("App routing", () => {
  it.each([
    ["/", "CALENDAR_VIEW"],
    ["/calendar-view", "CALENDAR_VIEW"],
    ["/campaigns/CMP-1", "CALENDAR_VIEW:CMP-1"],
    ["/privacy", "SHCC_PRIVACY_TITLE"],
  ])("%s opens %s", async (path, title) => {
    await openAt(path);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(title);
  });

  it("moves the old calendar address to the home page", async () => {
    await openAt("/calendar-view");
    await screen.findByText("CALENDAR_VIEW");
    expect(window.location.pathname).toBe("/");
  });

  it.each(["/nowhere", "/onboarding", "/my-campaigns"])("shows not found for %s, with a way home", async (path) => {
    await openAt(path);
    expect(await screen.findByText("SHCC_NOT_FOUND")).toBeInTheDocument();
    expect(screen.getByText("SHCC_BACK_HOME").getAttribute("href")).toBe("/");
  });
});
