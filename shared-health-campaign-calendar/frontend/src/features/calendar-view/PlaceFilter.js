/**
 * "What is coming to my district?": the filter by state (or region) and district, for one country. Places come from
 * the calendar service's area list; a country without one shows no filter. See usePlaceIds for what a place shows.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { calendarApi } from "../../services/calendarApi";
import { useCalendarText } from "./text";
import { fetchAllCampaigns } from "./useCalendarData";

const listOf = (key) => () => calendarApi.listAreas(key).then((res) => res?.Areas || []);
const under = (parents) => (key) => parents.some((p) => key.startsWith(`${p}/`));

/** The places that count: the districts picked, and the states picked with no district of theirs picked. */
export const placesPicked = ({ regions, districts }) => [...districts, ...regions.filter((r) => !districts.some((d) => d.startsWith(`${r}/`)))];

/**
 * The ids of the campaigns in the places picked (in the place, under it, or listed for the whole of a place above
 * it), or null when nothing is picked. `failed`: the places could not be read.
 */
export const usePlaceIds = (filters) => {
  const places = placesPicked(filters);
  const results = useQueries({
    queries: places.map((area) => ({
      queryKey: ["calendar-campaigns", "in", area],
      queryFn: () => fetchAllCampaigns((page) => calendarApi.searchCampaigns({ ...page, area, areaAndAbove: true })).then((list) => list.map((c) => c.id)),
    })),
  });
  if (!places.length) return { ids: null, loading: false, failed: false };
  return { ids: new Set(results.flatMap((r) => r.data || [])), loading: results.some((r) => r.isLoading), failed: results.some((r) => r.isError) };
};

/** country: the key of the one country on the page. Filter: the panel's dropdown (MultiFilter). */
const PlaceFilter = ({ country, filters, setFilter, Filter }) => {
  const { t } = useCalendarText();
  const { regions, districts } = filters;
  const { data: states = [] } = useQuery({ queryKey: ["area-children", country], queryFn: listOf(country), staleTime: Infinity });
  const below = useQueries({ queries: regions.map((key) => ({ queryKey: ["area-children", key], queryFn: listOf(key), staleTime: Infinity })) });
  const inside = below.flatMap((r) => r.data || []);
  if (!states.length) return null;
  const options = (areas) => areas.map((a) => ({ code: a.key, name: a.name }));
  return (
    <>
      <Filter
        id="hcal-filter-region"
        label={t("SHCC_FILTER_REGION")}
        allLabel={t("SHCC_ALL_REGIONS")}
        options={options(states)}
        value={regions}
        onChange={(next) => {
          setFilter("regions", next);
          setFilter("districts", districts.filter(under(next)));
        }}
      />
      {inside.length > 0 && (
        <Filter
          id="hcal-filter-district"
          label={t("SHCC_FILTER_DISTRICT")}
          allLabel={t("SHCC_ALL_DISTRICTS")}
          options={options(inside)}
          value={districts}
          onChange={(next) => setFilter("districts", next)}
        />
      )}
    </>
  );
};

export default PlaceFilter;
