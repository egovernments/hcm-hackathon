import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describeChange, logRows, stampOf, useChangeLog } from "./changeLog";
import { calendarApi } from "../../services/calendarApi";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { getCampaignHistory: jest.fn(), searchAudit: jest.fn() },
}));

/** Shows the values next to the key, so a test can see what a sentence says. */
const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);
const opts = { t, locale: "en-GB", countryName: (k) => `Land of ${k}` };
const day = (y, m, d, h = 12) => Date.UTC(y, m - 1, d, h);

describe("stampOf", () => {
  it("gives the date and a 24-hour time", () => {
    const ms = new Date(2026, 11, 22, 14, 30).getTime();
    expect(stampOf(ms, "en-GB")).toBe("22 Dec 2026, 14:30");
  });

  it("keeps the reader's own date in the last second of a quarter hour", () => {
    const ms = new Date(2026, 11, 22, 14, 29, 59).getTime();
    expect(stampOf(ms, "en-GB")).toBe("22 Dec 2026, 14:29");
  });

  it("gives nothing for no time", () => {
    expect(stampOf(undefined, "en-GB")).toBe("");
  });
});

describe("describeChange", () => {
  it("names the simple actions", () => {
    expect(describeChange({ action: "CREATED" }, opts)).toEqual(["SHCC_MY_LOG_CREATED"]);
    expect(describeChange({ action: "DELETED" }, opts)).toEqual(["SHCC_MY_LOG_DELETED"]);
    expect(describeChange({ action: "OWNER_EMAILS_STOPPED" }, opts)).toEqual(["SHCC_MY_LOG_EMAILS_STOPPED"]);
    expect(describeChange({ action: "SOMETHING_NEW" }, opts)).toEqual(["SHCC_MY_LOG_OTHER"]);
  });

  it("gives one sentence per changed field, in order", () => {
    const out = describeChange(
      {
        action: "UPDATED",
        changes: {
          reason: "Dates changed",
          endDate: { from: day(2027, 1, 14), to: day(2027, 1, 20) },
          name: { from: "Old", to: "New" },
          campaignType: { from: "POLIO", to: "SMC" },
          projectType: { from: "Polio", to: "SMC" },
          status: { from: "PLANNED", to: "ACTIVE" },
          ownerStage: { from: "PLANNED", to: "CONFIRMED" },
          organisationName: { from: null, to: "Helping Hands" },
          countryKey: { from: "kenya", to: null },
          areas: { added: ["a", "b"], removed: [], removedCount: 3 },
          activities: { added: [] },
          planUrl: { from: null, to: "https://example.org/plan" },
          tags: { from: [], to: ["x"] },
          boundaryCodes: { added: ["B1"] },
          seriesId: { from: "s1", to: "s2" },
        },
      },
      opts,
    );
    expect(out).toEqual([
      'SHCC_MY_LOG_NAME {"from":"Old","to":"New"}',
      'SHCC_MY_LOG_TYPE {"from":"Polio vaccination","to":"Seasonal malaria chemoprevention (SMC)"}',
      'SHCC_MY_LOG_END {"from":"14 Jan 2027","to":"20 Jan 2027"}',
      'SHCC_MY_LOG_STATUS {"from":"Planned","to":"Active"}',
      'SHCC_MY_LOG_STAGE {"from":"SHCC_STATUS_PLANNED","to":"SHCC_STATUS_CONFIRMED"}',
      'SHCC_MY_LOG_ORG {"from":"—","to":"Helping Hands"}',
      'SHCC_MY_LOG_COUNTRY {"from":"Land of kenya","to":"—"}',
      'SHCC_MY_LOG_AREAS {"added":2,"removed":3}',
      "SHCC_MY_LOG_EVENTS",
      "SHCC_MY_LOG_PLAN",
      "SHCC_MY_LOG_TAGS",
    ]);
  });

  it("uses the project type when the type code did not change, and keeps unknown codes", () => {
    expect(describeChange({ action: "UPDATED", changes: { projectType: { from: "polio", to: "Other thing" } } }, opts)).toEqual([
      'SHCC_MY_LOG_TYPE {"from":"Polio vaccination","to":"Other thing"}',
    ]);
    expect(describeChange({ action: "STATUS_CHANGED", changes: { startDate: { from: null, to: "x" } } }, opts)).toEqual([
      'SHCC_MY_LOG_START {"from":"—","to":"—"}',
    ]);
  });

  it("falls back to a general sentence when nothing it knows changed", () => {
    expect(describeChange({ action: "UPDATED", changes: { reason: "x", hierarchyType: { from: "A", to: "B" } } }, opts)).toEqual([
      "SHCC_MY_LOG_OTHER",
    ]);
    expect(describeChange({ action: "UPDATED" }, opts)).toEqual(["SHCC_MY_LOG_OTHER"]);
  });
});

describe("logRows", () => {
  const campaign = { id: "c1", name: "Polio round 1" };

  it("lists the partner's own changes newest first, with their reasons", () => {
    const rows = logRows(
      [
        {
          campaign,
          items: [
            { kind: "CAMPAIGN", action: "CREATED", time: 100, actorKind: "PARTNER" },
            {
              kind: "CAMPAIGN",
              action: "UPDATED",
              time: 300,
              actorKind: "PARTNER",
              changes: { reason: "  Plans changed ", name: { from: "A", to: "B" }, endDate: { from: day(2027, 1, 1), to: day(2027, 1, 2) } },
            },
            { kind: "CAMPAIGN", action: "STATUS_CHANGED", time: 400, actorKind: "SYSTEM", changes: { status: { from: "PLANNED", to: "ACTIVE" } } },
            { kind: "FLAG", action: "CREATED", time: 500 },
          ],
        },
      ],
      [],
      opts,
    );
    expect(rows.map((r) => [r.time, r.what.split(" ")[0], r.reason, r.campaign])).toEqual([
      [300, "SHCC_MY_LOG_NAME", "Plans changed", "Polio round 1"],
      [300, "SHCC_MY_LOG_END", "Plans changed", "Polio round 1"],
      [100, "SHCC_MY_LOG_CREATED", "", "Polio round 1"],
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });

  it("adds deleted campaigns once, by their last name", () => {
    const rows = logRows(
      [{ campaign, items: [] }],
      [
        { entityId: "c9", action: "DELETED", time: 200, actorKind: "PARTNER", changes: { name: { from: "Vitamin A round" }, reason: "Cancelled" } },
        { entityId: "c1", action: "DELETED", time: 250, changes: {} },
        { entityId: "c8", action: "DELETED", time: 150 },
      ],
      opts,
    );
    expect(rows).toEqual([
      expect.objectContaining({ campaignId: "c9", campaign: "Vitamin A round", what: "SHCC_MY_LOG_DELETED", reason: "Cancelled", time: 200 }),
      expect.objectContaining({ campaignId: "c8", campaign: "—", reason: "" }),
    ]);
  });
});

describe("useChangeLog", () => {
  const wrapper = ({ children }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
  );
  const mine = [
    { id: "c1", name: "One" },
    { id: "c2", name: "Two" },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaignHistory.mockImplementation((id) => Promise.resolve({ History: [{ action: "CREATED", time: id === "c1" ? 1 : 2 }] }));
    calendarApi.searchAudit.mockResolvedValue({
      AuditEntries: [
        { entityId: "c7", actorUserId: "u1", action: "DELETED" },
        { entityId: "c8", actorUserId: "someone-else", action: "DELETED" },
        { entityId: "c9", action: "DELETED" },
      ],
    });
  });

  it("reads every campaign's history and only the partner's own deletions", async () => {
    const { result } = renderHook(() => useChangeLog(mine, "u1"), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("c1", 100);
    expect(calendarApi.searchAudit).toHaveBeenCalledWith({ entityType: "CAMPAIGN", actions: ["DELETED"], limit: 200 });
    expect(result.current.histories.map((h) => [h.campaign.id, h.items.length])).toEqual([
      ["c1", 1],
      ["c2", 1],
    ]);
    expect(result.current.deleted.map((e) => e.entityId)).toEqual(["c7"]);
    expect(result.current.isError).toBe(false);
  });

  it("keeps to one campaign, also a deleted one", async () => {
    const { result } = renderHook(() => useChangeLog(mine, "u1", "c7"), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(calendarApi.getCampaignHistory).not.toHaveBeenCalled();
    expect(result.current.histories).toEqual([]);
    expect(result.current.deleted.map((e) => e.entityId)).toEqual(["c7"]);
  });

  it("does not search deletions without a partner, and says when a history fails", async () => {
    calendarApi.getCampaignHistory.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useChangeLog(mine, undefined), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(calendarApi.searchAudit).not.toHaveBeenCalled();
    expect(result.current.deleted).toEqual([]);
  });
});
