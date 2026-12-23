import { fireEvent, screen } from "@testing-library/react";
import StartCampaignPage from "./StartCampaignPage";
import { loadDraft } from "./draftStore";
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

  it("forgets the answers when someone leaves with Back", () => {
    renderAt(<StartCampaignPage />, { path: "/add" });
    fireEvent.change(document.querySelector("input[type=date]"), { target: { value: "2099-03-01" } });
    expect(loadDraft()).not.toBeNull();
    // Picking the date moved on, so Back first returns to the date and keeps it.
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_BACK" }));
    expect(document.querySelector("input[type=date]")).toHaveValue("2099-03-01");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
    expect(loadDraft()).toBeNull();
  });

  it("sends a signed-in partner to their own Add Campaign", () => {
    setToken("tok");
    renderAt(<StartCampaignPage />, { path: "/add" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });
});
