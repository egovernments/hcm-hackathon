import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { addMenuText } from "../utils/campaignCalendarText";

const ROLES = ["CAMPAIGN_MANAGER", "MICROPLAN_CAMPAIGN_INTEGRATOR", "SYSTEM_ADMINISTRATOR", "SUPERUSER"];

const calendarActions = () => {
  const link = { displayName: "HCM_CAMPAIGN_CALENDAR", navigationURL: `/${window?.contextPath}/employee/campaign/campaign-calendar`, leftIcon: "Today", path: "HCM_CAMPAIGN_CALENDAR" };
  return [
    { ...link, url: "card", parentModule: "CAMPAIGN_CALENDAR" },
    { ...link, url: "url" },
  ];
};

/**
 * Wraps useAccessControl so the home page and side menu link to the campaign calendar. Both are built
 * from the access-control master on the server; when that lists the calendar itself, nothing is added.
 */
export const withCampaignCalendarLink = (useAccessControl) => (...args) => {
  const response = useAccessControl(...args);
  const { i18n } = useTranslation();
  const actions = response?.data?.actions;
  const data = useMemo(() => {
    const isListed = actions?.some(({ navigationURL }) => navigationURL?.includes("/campaign/campaign-calendar"));
    if (!actions || isListed || !Digit.Utils.didEmployeeHasAtleastOneRole(ROLES)) return response?.data;
    addMenuText(i18n);
    return { ...response.data, actions: [...calendarActions(), ...actions] };
  }, [response?.data, i18n.language]);
  return { ...response, data };
};
