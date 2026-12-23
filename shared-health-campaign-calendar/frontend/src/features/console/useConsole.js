/**
 * Data of the signed-in console, read from campaign-calendar-service with the partner's token.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { calendarApi } from "../../services/calendarApi";
import { todayDay } from "../calendar-view/dates";
import { mapCalendarCampaigns } from "../calendar-view/mapCalendarCampaign";
import { span } from "../calendar-view/model";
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

/** Running and coming campaigns first, the next one on top; then the finished ones, the latest on top. */
export const soonestFirst = (list, today = todayDay()) => {
  const done = (c) => span(c).e < today;
  return [...list].sort((a, b) => done(a) - done(b) || (done(a) ? span(b).e - span(a).e : span(a).s - span(b).s));
};

/** Every campaign the partner added (search with mine: true), as the calendar's campaigns. */
export const fetchMine = async (token) => {
  const all = [];
  for (let offset = 0; offset < MAX; offset += PAGE) {
    const res = await calendarApi.searchCampaigns({ mine: true, limit: PAGE, offset }, token);
    const page = res?.Campaigns || [];
    all.push(...page);
    if (page.length < PAGE || all.length >= (res?.totalCount ?? all.length)) break;
  }
  return soonestFirst(mapCalendarCampaigns(all));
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

/** The campaigns changed last: where the newest updates are. */
export const changedLast = (list, most = 5) => [...list].sort((a, b) => b.changedAt - a.changedAt).slice(0, most);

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
