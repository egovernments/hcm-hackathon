import { useEffect, useState } from "react";
import { reportServiceUrl, searchCampaigns } from "../../services/reportAssistant/reportService";
import { SAMPLE_CAMPAIGNS } from "../../services/reportAssistant/mockData";

/**
 * The campaigns to choose from. status is "sample" when no report service is configured,
 * then "loading", and "ready" or "failed". A failed call leaves the list empty, so that
 * sample campaigns are never mistaken for real ones.
 */
const useCampaigns = (tenantId) => {
  const url = reportServiceUrl(window.globalConfigs);
  const [state, setState] = useState(url ? { status: "loading", campaigns: [] } : { status: "sample", campaigns: SAMPLE_CAMPAIGNS });

  useEffect(() => {
    if (!url) return undefined;
    let current = true;
    searchCampaigns(url, tenantId).then(
      (campaigns) => current && setState({ status: "ready", campaigns }),
      () => current && setState({ status: "failed", campaigns: [] }),
    );
    return () => {
      current = false;
    };
  }, [url, tenantId]);

  return state;
};

export default useCampaigns;
