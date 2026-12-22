import {
  addCampaignToCalendar,
  buildCalendarCampaignDetails,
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
