import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { buildOverlapFilter, toCalendarCampaigns } from "../utils/campaignCalendar";

const PAGE_SIZE = 100; // the most project-factory returns per search

const fetchOverlappingCampaigns = async ({ tenantId, firstDay, lastDay }) => {
  const campaigns = [];
  let page;
  do {
    const response = await Digit.CustomService.getResponse({
      url: "/project-factory/v1/project-type/search",
      body: {
        CampaignDetails: {
          tenantId,
          ...buildOverlapFilter(firstDay, lastDay),
          // id is unique, so campaigns cannot move between pages while we read them
          pagination: { sortBy: "id", sortOrder: "asc", limit: PAGE_SIZE, offset: campaigns.length },
        },
      },
    });
    page = response?.CampaignDetails || [];
    campaigns.push(...page);
  } while (page.length === PAGE_SIZE);
  return toCalendarCampaigns(campaigns);
};

/**
 * Every campaign of the tenant, from any user, that runs on at least one day of the window.
 * The key starts with SEARCH_CAMPAIGN so the create wizard's invalidation refreshes it too.
 */
const useCampaignCalendar = ({ tenantId, firstDay, lastDay }) =>
  useQuery({
    queryKey: ["SEARCH_CAMPAIGN", "CALENDAR", tenantId, firstDay, lastDay],
    queryFn: () => fetchOverlappingCampaigns({ tenantId, firstDay, lastDay }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchOnMount: "always",
  });

export default useCampaignCalendar;
