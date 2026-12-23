/**
 * Campaign data for the calendar view: from the calendar service, or the sample set when
 * CALENDAR_DATA_SOURCE is "sample".
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getConfig } from "../../config/appConfig";
import { calendarApi } from "../../services/calendarApi";
import { countryResolver, loadWorld } from "./countries";
import { areasOf, mapCalendarCampaigns } from "./mapCalendarCampaign";
import { OPEN_STATUSES, overlapsById } from "./overlaps";
import { sampleCampaigns } from "./sampleData";
import { useCalendarText } from "./text";

// campaign-calendar-service answers 400 above 200 a page (CampaignValidator.MAX_SEARCH_LIMIT).
const PAGE = 200;
const MAX = 5000;

export const isSampleMode = () => String(getConfig("CALENDAR_DATA_SOURCE")).toLowerCase() === "sample";

/** Reads every page of the search, up to MAX campaigns. */
export const fetchAllCampaigns = async (search = calendarApi.searchCampaigns) => {
  const all = [];
  for (let offset = 0; offset < MAX; offset += PAGE) {
    const res = await search({ limit: PAGE, offset });
    const page = res?.Campaigns || [];
    all.push(...page);
    const total = res?.totalCount ?? all.length;
    if (page.length < PAGE || all.length >= total) break;
  }
  return mapCalendarCampaigns(all);
};

export const useCampaigns = () => {
  const sample = isSampleMode();
  const query = useQuery({
    queryKey: ["calendar-campaigns", sample ? "sample" : "api"],
    queryFn: () => (sample ? sampleCampaigns() : fetchAllCampaigns()),
  });
  return { ...query, campaigns: query.data || [], sample };
};

/** Reads every page of the open overlaps, up to MAX. */
export const fetchAllOverlaps = async (search = calendarApi.searchOverlaps) => {
  const all = [];
  for (let offset = 0; offset < MAX; offset += PAGE) {
    const res = await search({ statuses: OPEN_STATUSES, limit: PAGE, offset });
    const page = res?.Clashes || [];
    all.push(...page);
    if (page.length < PAGE || all.length >= (res?.totalCount ?? all.length)) break;
  }
  return overlapsById(all);
};

const NO_OVERLAPS = new Map();

/** Campaign id → its overlaps. An extra on top of the calendar: until it loads, or if it fails, there are none. */
export const useOverlaps = () => {
  const query = useQuery({ queryKey: ["calendar-overlaps"], queryFn: () => fetchAllOverlaps(), enabled: !isSampleMode() });
  return query.data || NO_OVERLAPS;
};

/** Areas of one campaign, loaded when its details open. Sample campaigns carry their own. */
export const useCampaignAreas = (campaign) => {
  const needed = Boolean(campaign && !campaign.sample);
  const query = useQuery({
    queryKey: ["calendar-campaign", campaign?.id],
    queryFn: () => calendarApi.getCampaign(campaign.id),
    enabled: needed,
  });
  if (!campaign) return { areas: [], isLoading: false, isError: false };
  if (!needed) return { areas: campaign.areas || [], isLoading: false, isError: false };
  return { areas: query.data ? areasOf(query.data) : [], isLoading: query.isLoading, isError: query.isError };
};

/**
 * Countries of a list of campaigns, for the globe, the country pickers and every "where" line.
 * A campaign the service sends without a country is shown as "Country not given"; that is not a country.
 */
export const useCountries = (campaigns) => {
  const { t, locale } = useCalendarText();
  const { features, failed, resolve } = useWorld();
  const resolveCountry = useCallback(
    (key) => (key ? resolve(key) : { key: "", code: null, name: t("SHCC_COUNTRY_NOT_GIVEN"), lat: null, lng: null }),
    [resolve, t]
  );
  const countryName = useCallback((key) => resolveCountry(key).name, [resolveCountry]);
  const countries = useMemo(
    () =>
      [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))].map(resolve).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [campaigns, resolve, locale]
  );
  return { world: failed ? undefined : features, resolve, countryName, countries };
};

/** The world outline (for the globe) and a country resolver built from it. */
export const useWorld = () => {
  const [features, setFeatures] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadWorld()
      .then((f) => live && setFeatures(f))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);
  const resolve = useMemo(() => countryResolver(features || []), [features]);
  return { features, failed, resolve };
};
