import { screen, within } from "@testing-library/react";
import ChangeLogPage from "./ChangeLogPage";
import { useMyCampaigns } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { ME, mine, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { getCampaignHistory: jest.fn(), searchAudit: jest.fn() },
}));
jest.mock("../calendar-view/useCalendarData", () => ({
  useWorld: () => ({ resolve: (key) => ({ name: `Land of ${key}` }) }),
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useMyCampaigns: jest.fn(),
}));

const DAY = 86400000;
const now = Date.now();

const open = ({ route = "/my/changes", my = [mine({ id: "c1", name: "Polio round 1" })], loading = false } = {}) => {
  useMyCampaigns.mockReturnValue({ mine: my, isLoading: loading, isError: false, refetch: jest.fn() });
  return renderAt(<ChangeLogPage />, { path: route.startsWith("/my/changes/") ? "/my/changes/:campaignId" : "/my/changes", route, context: { me: ME } });
};

describe("ChangeLogPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaignHistory.mockResolvedValue({
      History: [
        { kind: "CAMPAIGN", action: "CREATED", time: now - 2 * DAY, actorKind: "PARTNER" },
        { kind: "CAMPAIGN", action: "UPDATED", time: now - DAY, actorKind: "PARTNER", changes: { reason: "Plans changed", name: { from: "A", to: "B" } } },
      ],
    });
    calendarApi.searchAudit.mockResolvedValue({
      AuditEntries: [
        { entityId: "c9", action: "DELETED", actorUserId: "u1", time: now, changes: { name: { from: "Vitamin A round" } } },
        { entityId: "c8", action: "DELETED", actorUserId: "u2", time: now, changes: { name: { from: "Not mine" } } },
      ],
    });
  });

  it("lists every change the partner made, newest first", async () => {
    open();
    expect(document.title).toBe("SHCC_MY_LOG_TITLE · SHCC_APP_TITLE");
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_MY_LOG_TITLE" })).toHaveFocus();
    expect(screen.getByText("SHCC_MY_LOG_LEAD")).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "SHCC_MY_CRUMB_HOME" })).toHaveAttribute("href", "/my");
    expect(within(crumbs).getByRole("link", { name: "SHCC_MY_TITLE" })).toHaveAttribute("href", "/my/campaigns");
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_MY_LOG_LOADING");

    await screen.findByRole("table");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "SHCC_MY_COL_WHEN",
      "SHCC_MY_COL_CAMPAIGN",
      "SHCC_MY_COL_WHAT",
      "SHCC_MY_COL_REASON",
    ]);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell").slice(1).map((c) => c.textContent))).toEqual([
      ["Vitamin A round", "SHCC_MY_LOG_DELETED", "SHCC_MY_NOT_GIVEN"],
      ["Polio round 1", "SHCC_MY_LOG_NAME", "Plans changed"],
      ["Polio round 1", "SHCC_MY_LOG_CREATED", "SHCC_MY_NOT_GIVEN"],
    ]);
    expect(rows[0].querySelector("time")).toHaveAttribute("dateTime", new Date(now).toISOString());
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("c1", 100);
  });

  it("shows one campaign's changes without the campaign column", async () => {
    open({ route: "/my/changes/c1" });
    expect(screen.getByText("SHCC_MY_LOG_LEAD_FOR")).toBeInTheDocument();
    await screen.findByRole("table");
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByText("SHCC_MY_LOG_DELETED")).not.toBeInTheDocument();
  });

  it("shows a deleted campaign's deletion", async () => {
    open({ route: "/my/changes/c9" });
    expect(await screen.findByText("SHCC_MY_LOG_DELETED")).toBeInTheDocument();
    expect(screen.getByText("SHCC_MY_LOG_LEAD_FOR")).toBeInTheDocument();
    expect(calendarApi.getCampaignHistory).not.toHaveBeenCalled();
  });

  it("says when there is nothing yet", async () => {
    calendarApi.searchAudit.mockResolvedValue({ AuditEntries: [] });
    open({ my: [] });
    expect(await screen.findByText("SHCC_MY_LOG_NONE")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("waits for the partner's campaigns", () => {
    open({ loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_MY_LOG_LOADING");
  });

  it("says when the changes cannot be read", async () => {
    calendarApi.getCampaignHistory.mockRejectedValue(new Error("down"));
    calendarApi.searchAudit.mockResolvedValue({ AuditEntries: [] });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("SHCC_MY_LOG_FAILED");
  });
});
