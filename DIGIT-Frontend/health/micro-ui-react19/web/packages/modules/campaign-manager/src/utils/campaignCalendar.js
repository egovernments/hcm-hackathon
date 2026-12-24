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

// The owner's answer to the share popup, kept on the campaign when it was created. Only a yes
// counts: a campaign created before the popup existed, or one whose owner said no, stays off the
// calendar.
export const isSharedWithCalendar = (campaign) => campaign?.additionalDetails?.shareToCalendar === true;

// A campaign updated in Console is saved as a new campaign pointing at the one it replaces
// (parentId). The calendar knows the family by the first campaign, the only one the share popup is
// shown for, so edits walk up to it. The limit only guards against a parentId loop.
const MAX_PARENT_HOPS = 20;

// What an edit may change that the calendar shows.
const CALENDAR_FIELDS = ["campaignName", "projectType", "hierarchyType", "startDate", "endDate", "status"];

const pickCalendarFields = (changes = {}) => {
  const picked = {};
  CALENDAR_FIELDS.forEach((field) => {
    const value = changes?.[field];
    if (value !== undefined && value !== null && value !== "") picked[field] = value;
  });
  if (Array.isArray(changes?.boundaries)) picked.boundaries = changes.boundaries;
  return picked;
};

// The date screens change projects, not the campaign. When the campaign's own project is among
// those just saved, its dates are the campaign's new dates.
const datesFromProjects = (projects, projectId) => {
  const project = (projects || []).find((item) => item?.id && item.id === projectId);
  return project ? pickCalendarFields({ startDate: project.startDate, endDate: project.endDate }) : {};
};

// isOverrideDatesFromProject: a created campaign's dates live on its project, which is what the
// date screens change. A search for one id also returns the campaign's boundaries. useCache is
// off because CustomService otherwise keeps the first answer for the whole page session, and a
// second edit of the same campaign would then sync the first edit's data.
const searchCampaign = async (tenantId, campaignId) => {
  const response = await withTimeout(
    Digit.CustomService.getResponse({
      url: "/project-factory/v1/project-type/search",
      body: { CampaignDetails: { tenantId, ids: [campaignId], isOverrideDatesFromProject: true } },
      useCache: false,
    })
  );
  const campaign = response?.CampaignDetails?.[0];
  if (!campaign) throw new Error("CAMPAIGN_NOT_FOUND");
  return campaign;
};

const findSharedCampaign = async (tenantId, campaign) => {
  let first = campaign;
  for (let hops = 0; first?.parentId; hops += 1) {
    if (hops >= MAX_PARENT_HOPS) throw new Error("CAMPAIGN_NOT_FOUND");
    first = await searchCampaign(tenantId, first.parentId);
  }
  return first;
};

// Brings the calendar's copy of a campaign up to date after it is edited or cancelled in Console.
//
// - campaignId: the campaign that was edited.
// - campaign: the campaign as the screen already holds it after the save, if it does. A campaign
//   with no parent that was never shared is then left alone without a search, so editing a draft
//   costs nothing and cannot fail here.
// - changes: what the edit saved (name, type, hierarchy, dates, boundaries, status). It is laid
//   over the search, which can miss a save for a moment: project-factory and the project service
//   write in the background.
// - projects: projects the edit saved in the project service.
//
// The details are sent as the first create sent them: action "create", so a campaign edited back
// to drafted in HCM stays planned on the calendar, and the id the calendar knows it by.
// Returns { ok: true, skipped: true } when the campaign is not shared, { ok: true, response } once
// the calendar has it, or { ok: false, errorCode }; it never throws.
export const syncCampaignEditToCalendar = async ({ tenantId, campaignId, campaign, changes, projects } = {}) => {
  if (campaign?.additionalDetails && !campaign.parentId && !isSharedWithCalendar(campaign)) {
    return { ok: true, skipped: true };
  }
  try {
    const current = await searchCampaign(tenantId, campaignId);
    const shared = await findSharedCampaign(tenantId, current);
    if (!isSharedWithCalendar(shared)) return { ok: true, skipped: true };
    const details = buildCalendarCampaignDetails({
      ...current,
      ...pickCalendarFields(changes),
      ...datesFromProjects(projects, current.projectId),
      id: shared.id,
      campaignNumber: current.campaignNumber || shared.campaignNumber,
      action: "create",
    });
    return syncCampaignToCalendar(details);
  } catch (error) {
    return { ok: false, errorCode: getErrorCode(error) };
  }
};
