import { I18N_KEYS } from "./i18nKeyConstants";

const KEYS = I18N_KEYS.CAMPAIGN_CALENDAR;

// English shown until these keys are added to the localization service
const DEFAULT_TEXT = {
  [KEYS.HCM_CAMPAIGN_CALENDAR]: "Campaign calendar",
  [KEYS.CAMPAIGN_CALENDAR_CARD_HEADER]: "Campaign calendar",
  [KEYS.MODULE_CARD_DESC_CAMPAIGN_CALENDAR]: "See every campaign by date and add another on the same dates",
  [KEYS.CAMPAIGN_CALENDAR_LINK_HCM_CAMPAIGN_CALENDAR]: "Open calendar",
  [KEYS.HCM_CALENDAR_DESC]: "All campaigns, from every team. Select a campaign or a range of days to add another campaign on the same dates.",
  [KEYS.HCM_CALENDAR_PREVIOUS_MONTH]: "Previous month",
  [KEYS.HCM_CALENDAR_NEXT_MONTH]: "Next month",
  [KEYS.HCM_CALENDAR_TODAY]: "Today",
  [KEYS.HCM_CALENDAR_CAMPAIGN_TYPE]: "Campaign type",
  [KEYS.HCM_CALENDAR_ALL_TYPES]: "All types",
  [KEYS.HCM_CALENDAR_STATUS]: "Status",
  [KEYS.HCM_CALENDAR_STATUS_DRAFTED]: "Draft",
  [KEYS.HCM_CALENDAR_STATUS_CREATING]: "Being created",
  [KEYS.HCM_CALENDAR_STATUS_CREATED]: "Created",
  [KEYS.HCM_CALENDAR_STATUS_FAILED]: "Failed",
  [KEYS.HCM_CALENDAR_LOADING]: "Loading campaigns",
  [KEYS.HCM_CALENDAR_LOAD_ERROR]: "The campaigns could not be loaded.",
  [KEYS.HCM_CALENDAR_RETRY]: "Try again",
  [KEYS.HCM_CALENDAR_DAY_LABEL]: "{{date}}, campaigns: {{total}}",
  [KEYS.HCM_CALENDAR_MORE]: "+{{total}} more",
  [KEYS.HCM_CALENDAR_MORE_LABEL]: "{{total}} more on {{date}}",
  [KEYS.HCM_CALENDAR_SELECT_DATES]: "Select dates",
  [KEYS.HCM_CALENDAR_SELECT_DATES_HINT]: "Select a campaign to use its dates, or select a start day and then an end day.",
  [KEYS.HCM_CALENDAR_SELECT_END_HINT]: "Select a later day to set the end date.",
  [KEYS.HCM_CALENDAR_IN_RANGE]: "Campaigns on these dates: {{total}}",
  [KEYS.HCM_CALENDAR_NONE_IN_RANGE]: "No campaigns on these dates.",
  [KEYS.HCM_CALENDAR_OPEN_CAMPAIGN]: "Open campaign",
  [KEYS.HCM_CALENDAR_ADD_CAMPAIGN]: "Add campaign",
  [KEYS.HCM_CALENDAR_NEW_DATES]: "New campaign dates: {{start}} to {{end}}. You can change them in the next steps.",
  [KEYS.HCM_CALENDAR_START_MOVED]: "A new campaign can start tomorrow at the earliest, so the start date was moved.",
  [KEYS.HCM_CALENDAR_DATES_TOO_EARLY]: "A new campaign must start tomorrow or later and end at least one day after it starts. Select later dates.",
  [KEYS.HCM_CALENDAR_CLEAR]: "Clear selection",
};

export const calendarText = (t, key, values = {}) => t(key, { defaultValue: DEFAULT_TEXT[key], ...values });

/** For the core home page and side menu, which translate the keys themselves and cannot pass a default. */
export const addMenuText = (i18n) => {
  [KEYS.HCM_CAMPAIGN_CALENDAR, KEYS.CAMPAIGN_CALENDAR_CARD_HEADER, KEYS.MODULE_CARD_DESC_CAMPAIGN_CALENDAR, KEYS.CAMPAIGN_CALENDAR_LINK_HCM_CAMPAIGN_CALENDAR]
    .filter((key) => !i18n.exists(key))
    .forEach((key) => i18n.addResource(i18n.language, i18n.options.defaultNS, key, DEFAULT_TEXT[key], { silent: true }));
};
