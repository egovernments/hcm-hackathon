import {
  addCampaignToCalendar,
  buildCalendarCampaignDetails,
  isSharedWithCalendar,
  syncCampaignEditToCalendar,
  syncCampaignToCalendar,
} from "../src/utils/campaignCalendar";

const httpError = (code, status = 400) => {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data: { Errors: [{ code }] } };
  return error;
};

describe("buildCalendarCampaignDetails", () => {
  const sent = {
    id: "sent-id",
    campaignNumber: "CMP-1",
    tenantId: "mz",
    campaignName: "Bednet round 1",
    projectType: "LLIN-mz",
    hierarchyType: "MICROPLAN",
    startDate: "2026-03-01T00:00:00.000Z",
    endDate: 1775001600000,
    status: "drafted",
    action: "create",
    deliveryRules: [{ cycles: [] }],
    resources: [{ fileStoreId: "f1" }],
    boundaries: [
      { code: "MZ", type: "Country", isRoot: true, includeAllChildren: false, extra: "dropped" },
      { code: "MZ_NAMPULA", type: "Province", includeAllChildren: true },
    ],
  };

  it("keeps only the fields the calendar uses", () => {
    const details = buildCalendarCampaignDetails(sent, {});
    expect(Object.keys(details).sort()).toEqual(
      [
        "action",
        "boundaries",
        "campaignName",
        "campaignNumber",
        "endDate",
        "hierarchyType",
        "id",
        "projectType",
        "sourceSystem",
        "startDate",
        "status",
        "tenantId",
      ].sort()
    );
    expect(details).not.toHaveProperty("deliveryRules");
    expect(details).not.toHaveProperty("resources");
    expect(details.sourceSystem).toBe("HCM");
  });

  it("converts dates to epoch milliseconds", () => {
    const details = buildCalendarCampaignDetails(sent, {});
    expect(details.startDate).toBe(Date.parse("2026-03-01T00:00:00.000Z"));
    expect(details.endDate).toBe(1775001600000);
  });

  it("drops dates that are empty or not dates", () => {
    const details = buildCalendarCampaignDetails({ startDate: "", endDate: "not a date" }, {});
    expect(details.startDate).toBeUndefined();
    expect(details.endDate).toBeUndefined();
  });

  it("prefers what project-factory saved for identity fields", () => {
    const details = buildCalendarCampaignDetails(sent, { id: "saved-id", campaignNumber: "CMP-SAVED", status: "created" });
    expect(details.id).toBe("saved-id");
    expect(details.campaignNumber).toBe("CMP-SAVED");
    expect(details.status).toBe("created");
  });

  it("prefers the dates that were sent", () => {
    const details = buildCalendarCampaignDetails({ startDate: 100, endDate: 200 }, { startDate: 1, endDate: 2 });
    expect(details.startDate).toBe(100);
    expect(details.endDate).toBe(200);
  });

  it("passes on each boundary's code, type and flags only", () => {
    const details = buildCalendarCampaignDetails(sent, {});
    expect(details.boundaries).toEqual([
      { code: "MZ", type: "Country", isRoot: true, includeAllChildren: false },
      { code: "MZ_NAMPULA", type: "Province", isRoot: undefined, includeAllChildren: true },
    ]);
  });

  it("falls back to saved boundaries, then to none", () => {
    expect(buildCalendarCampaignDetails({}, { boundaries: [{ code: "B" }] }).boundaries).toHaveLength(1);
    expect(buildCalendarCampaignDetails().boundaries).toEqual([]);
  });

  it("defaults the action to create", () => {
    expect(buildCalendarCampaignDetails({}, {}).action).toBe("create");
    expect(buildCalendarCampaignDetails({ action: "draft" }, {}).action).toBe("draft");
  });
});

describe("calendar calls", () => {
  const details = { id: "c1", campaignNumber: "CMP-1" };
  let getResponse;

  beforeEach(() => {
    getResponse = jest.fn();
    global.Digit = { CustomService: { getResponse } };
    delete window.globalConfigs;
  });

  afterEach(() => {
    jest.useRealTimers();
    delete global.Digit;
  });

  it("adds a campaign and returns the response", async () => {
    getResponse.mockResolvedValue({ CampaignDetails: details });
    await expect(addCampaignToCalendar(details)).resolves.toEqual({ ok: true, response: { CampaignDetails: details } });
    expect(getResponse).toHaveBeenCalledTimes(1);
    expect(getResponse).toHaveBeenCalledWith({
      url: "/campaign-calendar/v1/campaign/addToCalendar",
      body: { CampaignDetails: details },
      useCache: false,
      userService: false,
    });
  });

  it("never sends the user's profile", async () => {
    getResponse.mockResolvedValue({});
    await syncCampaignToCalendar(details);
    expect(getResponse.mock.calls[0][0].userService).toBe(false);
  });

  it("uses the service path from globalConfigs", async () => {
    window.globalConfigs = { getConfig: (key) => (key === "CAMPAIGN_CALENDAR_SERVICE_PATH" ? "calendar-api" : undefined) };
    getResponse.mockResolvedValue({});
    await syncCampaignToCalendar(details);
    expect(getResponse.mock.calls[0][0].url).toBe("/calendar-api/v1/campaign/syncToCalendar");
  });

  it("updates instead when the campaign is already in the calendar", async () => {
    getResponse.mockRejectedValueOnce(httpError("CAMPAIGN_ALREADY_IN_CALENDAR", 409)).mockResolvedValueOnce({ synced: true });
    await expect(addCampaignToCalendar(details)).resolves.toEqual({ ok: true, response: { synced: true } });
    expect(getResponse.mock.calls.map(([request]) => request.url)).toEqual([
      "/campaign-calendar/v1/campaign/addToCalendar",
      "/campaign-calendar/v1/campaign/syncToCalendar",
    ]);
  });

  it("returns the service's error code instead of throwing", async () => {
    getResponse.mockRejectedValue(httpError("INVALID_DATES"));
    await expect(addCampaignToCalendar(details)).resolves.toEqual({ ok: false, errorCode: "INVALID_DATES" });
    expect(getResponse).toHaveBeenCalledTimes(1);
  });

  it("reports a sync failure the same way", async () => {
    getResponse.mockRejectedValue(httpError("CAMPAIGN_NOT_FOUND", 404));
    await expect(syncCampaignToCalendar(details)).resolves.toEqual({ ok: false, errorCode: "CAMPAIGN_NOT_FOUND" });
  });

  it("uses the error message when the service sent no code", async () => {
    getResponse.mockRejectedValue(new Error("Network Error"));
    await expect(addCampaignToCalendar(details)).resolves.toEqual({ ok: false, errorCode: "Network Error" });
  });

  it("uses a generic code when there is nothing else", async () => {
    getResponse.mockRejectedValue({});
    await expect(syncCampaignToCalendar(details)).resolves.toEqual({ ok: false, errorCode: "CAMPAIGN_CALENDAR_ERROR" });
  });

  it("gives up after 15 seconds", async () => {
    jest.useFakeTimers();
    getResponse.mockReturnValue(new Promise(() => {}));
    const result = addCampaignToCalendar(details);
    jest.advanceTimersByTime(14999);
    await Promise.resolve();
    jest.advanceTimersByTime(1);
    await expect(result).resolves.toEqual({ ok: false, errorCode: "CAMPAIGN_CALENDAR_TIMEOUT" });
  });

  it("clears its timer once the call finishes", async () => {
    jest.useFakeTimers();
    getResponse.mockResolvedValue({});
    await syncCampaignToCalendar(details);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("isSharedWithCalendar", () => {
  it("counts only a yes", () => {
    expect(isSharedWithCalendar({ additionalDetails: { shareToCalendar: true } })).toBe(true);
    expect(isSharedWithCalendar({ additionalDetails: { shareToCalendar: false } })).toBe(false);
    expect(isSharedWithCalendar({ additionalDetails: { shareToCalendar: "true" } })).toBe(false);
    expect(isSharedWithCalendar({ additionalDetails: {} })).toBe(false);
    expect(isSharedWithCalendar(undefined)).toBe(false);
  });
});

describe("syncCampaignEditToCalendar", () => {
  const SEARCH_URL = "/project-factory/v1/project-type/search";
  const SYNC_URL = "/campaign-calendar/v1/campaign/syncToCalendar";
  const shared = { additionalDetails: { shareToCalendar: true } };
  const campaign = {
    id: "c1",
    campaignNumber: "CMP-1",
    tenantId: "mz",
    campaignName: "Bednet round 1",
    projectType: "LLIN-mz",
    hierarchyType: "MICROPLAN",
    startDate: 100,
    endDate: 200,
    status: "created",
    action: "draft",
    projectId: "p-root",
    parentId: null,
    boundaries: [{ code: "MZ", type: "Country", isRoot: true }],
    ...shared,
  };
  let getResponse;
  let campaignsById;

  // project-factory search by id, then the calendar call; a campaign missing from campaignsById is
  // not found
  beforeEach(() => {
    campaignsById = { c1: campaign };
    getResponse = jest.fn(({ url, body }) => {
      if (url === SEARCH_URL) {
        const found = campaignsById[body.CampaignDetails.ids[0]];
        return Promise.resolve({ CampaignDetails: found ? [found] : [] });
      }
      return Promise.resolve({ synced: true });
    });
    global.Digit = { CustomService: { getResponse } };
    delete window.globalConfigs;
  });

  afterEach(() => {
    delete global.Digit;
  });

  const calls = () => getResponse.mock.calls.map(([request]) => request.url);
  const sentToCalendar = () => getResponse.mock.calls.find(([request]) => request.url === SYNC_URL)?.[0].body.CampaignDetails;

  it("leaves a campaign the screen knows was never shared alone, without a call", async () => {
    const draft = { ...campaign, additionalDetails: { cycleData: {} } };
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", campaign: draft })).resolves.toEqual({
      ok: true,
      skipped: true,
    });
    expect(getResponse).not.toHaveBeenCalled();
  });

  it("searches when the screen's campaign has a parent, even without a yes of its own", async () => {
    campaignsById = { c2: { ...campaign, id: "c2", parentId: "c1", additionalDetails: {} }, c1: campaign };
    const child = campaignsById.c2;
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c2", campaign: child });
    expect(calls()).toEqual([SEARCH_URL, SEARCH_URL, SYNC_URL]);
    expect(sentToCalendar().id).toBe("c1");
  });

  it("searches for the campaign with its project's dates, never from the request cache", async () => {
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" });
    expect(getResponse.mock.calls[0][0]).toEqual({
      url: SEARCH_URL,
      body: { CampaignDetails: { tenantId: "mz", ids: ["c1"], isOverrideDatesFromProject: true } },
      useCache: false,
    });
  });

  it("skips a campaign whose owner did not share it", async () => {
    campaignsById = { c1: { ...campaign, additionalDetails: { shareToCalendar: false } } };
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" })).resolves.toEqual({ ok: true, skipped: true });
    expect(calls()).toEqual([SEARCH_URL]);
  });

  it("syncs a shared campaign as the first create sent it", async () => {
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" })).resolves.toEqual({
      ok: true,
      response: { synced: true },
    });
    expect(calls()).toEqual([SEARCH_URL, SYNC_URL]);
    expect(sentToCalendar()).toEqual({
      id: "c1",
      campaignNumber: "CMP-1",
      tenantId: "mz",
      campaignName: "Bednet round 1",
      projectType: "LLIN-mz",
      hierarchyType: "MICROPLAN",
      startDate: 100,
      endDate: 200,
      status: "created",
      action: "create",
      sourceSystem: "HCM",
      boundaries: [{ code: "MZ", type: "Country", isRoot: true, includeAllChildren: undefined }],
    });
  });

  it("lays what the edit saved over the search", async () => {
    const changes = {
      campaignName: "Bednet round 2",
      startDate: 300,
      endDate: 400,
      status: "cancelled",
      boundaries: [{ code: "MZ_NAMPULA", type: "Province" }],
      resources: [{ fileStoreId: "f1" }],
    };
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", changes });
    expect(sentToCalendar()).toMatchObject({
      campaignName: "Bednet round 2",
      startDate: 300,
      endDate: 400,
      status: "cancelled",
      boundaries: [{ code: "MZ_NAMPULA", type: "Province", isRoot: undefined, includeAllChildren: undefined }],
    });
    expect(sentToCalendar()).not.toHaveProperty("resources");
  });

  it("keeps the search's values where the edit saved nothing", async () => {
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", changes: { campaignName: "", startDate: null } });
    expect(sentToCalendar()).toMatchObject({ campaignName: "Bednet round 1", startDate: 100 });
  });

  it("sends an emptied boundary list as it is", async () => {
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", changes: { boundaries: [] } });
    expect(sentToCalendar().boundaries).toEqual([]);
  });

  it("takes the dates of the campaign's own project from the projects just saved", async () => {
    const projects = [
      { id: "p-district", startDate: 1, endDate: 2 },
      { id: "p-root", startDate: 500, endDate: 600 },
    ];
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", projects });
    expect(sentToCalendar()).toMatchObject({ startDate: 500, endDate: 600 });
  });

  it("ignores saved projects that are not the campaign's own", async () => {
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1", projects: [{ id: "p-district", startDate: 1, endDate: 2 }, null] });
    expect(sentToCalendar()).toMatchObject({ startDate: 100, endDate: 200 });
  });

  it("uses the first campaign of an updated family, and its answer", async () => {
    campaignsById = {
      c3: { ...campaign, id: "c3", parentId: "c2", additionalDetails: {}, campaignName: "Latest" },
      c2: { ...campaign, id: "c2", parentId: "c1", additionalDetails: {} },
      c1: campaign,
    };
    await syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c3" });
    expect(calls()).toEqual([SEARCH_URL, SEARCH_URL, SEARCH_URL, SYNC_URL]);
    expect(sentToCalendar()).toMatchObject({ id: "c1", campaignName: "Latest" });
  });

  it("skips a family whose first campaign was not shared", async () => {
    campaignsById = {
      c2: { ...campaign, id: "c2", parentId: "c1", ...shared },
      c1: { ...campaign, additionalDetails: {} },
    };
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c2" })).resolves.toEqual({ ok: true, skipped: true });
  });

  it("reports a campaign the search cannot find", async () => {
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "missing" })).resolves.toEqual({
      ok: false,
      errorCode: "CAMPAIGN_NOT_FOUND",
    });
    expect(calls()).toEqual([SEARCH_URL]);
  });

  it("reports a parent the search cannot find", async () => {
    campaignsById = { c2: { ...campaign, id: "c2", parentId: "gone" } };
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c2" })).resolves.toEqual({
      ok: false,
      errorCode: "CAMPAIGN_NOT_FOUND",
    });
  });

  it("stops following a parent loop", async () => {
    campaignsById = { c1: { ...campaign, parentId: "c1" } };
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" })).resolves.toEqual({
      ok: false,
      errorCode: "CAMPAIGN_NOT_FOUND",
    });
    expect(calls()).toHaveLength(21);
  });

  it("returns a failed search's error code instead of throwing", async () => {
    getResponse.mockImplementation(() => Promise.reject(httpError("INTERNAL_SERVER_ERROR", 500)));
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" })).resolves.toEqual({
      ok: false,
      errorCode: "INTERNAL_SERVER_ERROR",
    });
  });

  it("returns the calendar's error code", async () => {
    getResponse.mockImplementation(({ url }) =>
      url === SEARCH_URL ? Promise.resolve({ CampaignDetails: [campaign] }) : Promise.reject(httpError("INVALID_DATES"))
    );
    await expect(syncCampaignEditToCalendar({ tenantId: "mz", campaignId: "c1" })).resolves.toEqual({
      ok: false,
      errorCode: "INVALID_DATES",
    });
  });

  it("works with no arguments at all", async () => {
    await expect(syncCampaignEditToCalendar()).resolves.toEqual({ ok: false, errorCode: "CAMPAIGN_NOT_FOUND" });
  });
});
