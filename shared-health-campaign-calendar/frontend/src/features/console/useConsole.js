/**
 * Data of the signed-in console, read from campaign-calendar-service with the partner's token.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { calendarApi } from "../../services/calendarApi";
import { mapCalendarCampaigns } from "../calendar-view/mapCalendarCampaign";
import { authed, getToken } from "./session";

const PAGE = 200; // the service's most per page
const MAX = 1000;

export const ME_KEY = ["console-me"];
export const MINE_KEY = ["console-mine"];

/** Counted messages: KEY_ONE and KEY_MANY, with {{count}}. */
export const useConsoleText = () => {
  const { t } = useTranslation();
  const n = (count, key, values = {}) => t(count === 1 ? `${key}_ONE` : `${key}_MANY`, { count, ...values });
  return { t, n };
};

/** The signed-in partner: { id, email, name, organisation }. */
export const useMe = () =>
  useQuery({
    queryKey: ME_KEY,
    queryFn: () => authed((token) => calendarApi.getMe(token)).then((res) => res?.User || null),
    enabled: Boolean(getToken()),
    retry: false,
  });

/** Every campaign the partner added (search with mine: true), as the calendar's campaigns. */
export const fetchMine = async (token) => {
  const all = [];
  for (let offset = 0; offset < MAX; offset += PAGE) {
    const res = await calendarApi.searchCampaigns({ mine: true, limit: PAGE, offset }, token);
    const page = res?.Campaigns || [];
    all.push(...page);
    if (page.length < PAGE || all.length >= (res?.totalCount ?? all.length)) break;
  }
  return mapCalendarCampaigns(all);
};

export const useMyCampaigns = () => {
  const query = useQuery({ queryKey: MINE_KEY, queryFn: () => authed(fetchMine), enabled: Boolean(getToken()) });
  return { ...query, mine: query.data || [] };
};

/** The fixed list of campaign types, for the add form: [{ code, name }]. */
export const useCampaignTypes = () =>
  useQuery({
    queryKey: ["campaign-types"],
    queryFn: () => calendarApi.getCampaignTypes().then((res) => res?.CampaignTypes || []),
    staleTime: Infinity,
  });

/** Countries in the service's area list: [{ key, name, path }]. */
export const useAreaCountries = () =>
  useQuery({
    queryKey: ["area-countries"],
    queryFn: () => calendarApi.listAreas().then((res) => res?.Areas || []),
    staleTime: Infinity,
  });

/** The latest changes of some campaigns, newest first, each with its campaign. */
export const useHistories = (campaigns, limit = 8) => {
  const results = useQueries({
    queries: campaigns.map((c) => ({
      queryKey: ["campaign-history", c.id],
      queryFn: () => calendarApi.getCampaignHistory(c.id, limit),
    })),
  });
  const items = results
    .flatMap((r, i) => (r.data?.History || []).map((h) => ({ ...h, campaign: campaigns[i] })))
    .sort((a, b) => (b.time || 0) - (a.time || 0))
    .slice(0, limit);
  return { items, isLoading: results.some((r) => r.isLoading) };
};
