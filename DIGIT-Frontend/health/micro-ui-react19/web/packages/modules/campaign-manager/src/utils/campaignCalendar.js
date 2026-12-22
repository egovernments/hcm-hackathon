// Shares a campaign with the Shared Health Campaign Calendar (campaign-calendar-service).
//
// A calendar error never undoes or blocks the HCM save; callers get a result object back instead
// of an exception.

const CALENDAR_TIMEOUT_MS = 15000;

const getCalendarServiceUrl = () => {
  const path = window.globalConfigs?.getConfig?.("CAMPAIGN_CALENDAR_SERVICE_PATH") || "campaign-calendar";
  return `/${path}`;
};

const toEpoch = (value) => {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number") return value;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? undefined : parsed;
};

// Builds the calendar's CampaignDetails from what was just sent to project-factory and what it
// returned. Only the fields the calendar uses are sent, so resources, delivery conditions and
// other campaign data stay in HCM.
//
// - status and action are sent as HCM has them. The service reads action "create" first, so the
//   final create's status "drafted" is stored as a planned campaign, not a draft.
// - hierarchyType is needed: the service looks boundary codes up in its area list per hierarchy.
// - boundaries are every boundary Console saved, each level listed explicitly. The service does not
//   expand includeAllChildren itself; the flags are passed on as information.
// - deliveryRules are left out: the service ignores them and compares start and end dates only.
// - interventions and stage are left out: the service defaults to projectType and PLANNED.
export const buildCalendarCampaignDetails = (sentDetails = {}, savedDetails = {}) => ({
  id: savedDetails?.id || sentDetails?.id,
  campaignNumber: savedDetails?.campaignNumber || sentDetails?.campaignNumber,
  tenantId: savedDetails?.tenantId || sentDetails?.tenantId,
  campaignName: savedDetails?.campaignName || sentDetails?.campaignName,
  projectType: savedDetails?.projectType || sentDetails?.projectType,
  hierarchyType: savedDetails?.hierarchyType || sentDetails?.hierarchyType,
  startDate: toEpoch(sentDetails?.startDate ?? savedDetails?.startDate),
  endDate: toEpoch(sentDetails?.endDate ?? savedDetails?.endDate),
  status: savedDetails?.status || sentDetails?.status,
  action: sentDetails?.action || "create",
  sourceSystem: "HCM",
  boundaries: (sentDetails?.boundaries || savedDetails?.boundaries || []).map((boundary) => ({
    code: boundary?.code,
    type: boundary?.type,
    isRoot: boundary?.isRoot,
    includeAllChildren: boundary?.includeAllChildren,
  })),
});

const withTimeout = (promise) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("CAMPAIGN_CALENDAR_TIMEOUT")), CALENDAR_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const callCalendar = (endpoint, campaignDetails) =>
  withTimeout(
    Digit.CustomService.getResponse({
      url: `${getCalendarServiceUrl()}/v1/campaign/${endpoint}`,
      body: { CampaignDetails: campaignDetails },
      useCache: false,
      // Keeps the user's profile (name, phone, email) out of RequestInfo: the calendar does not
      // need it, and its data is readable without login for now.
      userService: false,
    })
  );

const getErrorCode = (error) => error?.response?.data?.Errors?.[0]?.code || error?.message || "CAMPAIGN_CALENDAR_ERROR";

// Adds a newly created campaign to the calendar. A campaign that is already there (409
// CAMPAIGN_ALREADY_IN_CALENDAR) is updated instead, as the service's guide asks.
// Returns { ok: true, response } or { ok: false, errorCode }.
export const addCampaignToCalendar = async (campaignDetails) => {
  try {
    const response = await callCalendar("addToCalendar", campaignDetails);
    return { ok: true, response };
  } catch (error) {
    if (getErrorCode(error) === "CAMPAIGN_ALREADY_IN_CALENDAR") {
      return syncCampaignToCalendar(campaignDetails);
    }
    return { ok: false, errorCode: getErrorCode(error) };
  }
};

// Replaces the calendar's copy of a campaign, adding it if it is not there yet. Also the retry
// path after a failed add.
export const syncCampaignToCalendar = async (campaignDetails) => {
  try {
    const response = await callCalendar("syncToCalendar", campaignDetails);
    return { ok: true, response };
  } catch (error) {
    return { ok: false, errorCode: getErrorCode(error) };
  }
};
