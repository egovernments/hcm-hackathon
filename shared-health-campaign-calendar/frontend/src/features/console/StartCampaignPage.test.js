import { fireEvent, screen } from "@testing-library/react";
import StartCampaignPage from "./StartCampaignPage";
import { setToken, signOut } from "./session";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { listAreas: jest.fn(() => Promise.resolve({ Areas: [] })) },
}));

describe("StartCampaignPage", () => {
  beforeEach(() => window.sessionStorage.clear());
  afterEach(() => signOut());

  it("asks when the campaign goes live, with no sign-in, and Back goes to the public calendar", () => {
    renderAt(<StartCampaignPage />, { path: "/add" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("SHCC_AC_TITLE_GO_LIVE");
    expect(document.title).toBe("SHCC_AC_CRUMB_ADD · SHCC_APP_TITLE");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  it("sends a signed-in partner to their own Add Campaign", () => {
    setToken("tok");
    renderAt(<StartCampaignPage />, { path: "/add" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });
});
