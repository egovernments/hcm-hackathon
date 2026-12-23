/**
 * Calls to the report service (hackathon/reporting/openapi/report-service.yaml).
 * The service is used only when the global configuration gives its address in
 * REPORT_SERVICE_URL; without one the screen keeps to its sample data.
 */

/** The address of the service, without a trailing slash; empty when none is configured. */
export const reportServiceUrl = (globalConfigs) => (globalConfigs?.getConfig("REPORT_SERVICE_URL") || "").replace(/\/+$/, "");

/** A campaign of the service's context search, as the screen lists campaigns. */
export const toCampaign = (context, names = {}) => ({
  number: context.contextId,
  name: names[context.contextId] || context.contextId,
  start: context.campaignStartDate,
  end: context.campaignEndDate,
});

/** The service gives campaign numbers only; HCM's campaign search has their names. */
const campaignNames = async (tenantId) => {
  try {
    const response = await Digit.CustomService.getResponse({
      url: "/project-factory/v1/project-type/search",
      body: { CampaignDetails: { tenantId, pagination: { limit: 100, offset: 0 } } },
    });
    return Object.fromEntries((response?.CampaignDetails || []).map((item) => [item.campaignNumber, item.campaignName]));
  } catch {
    // The list still works with numbers in place of names.
    return {};
  }
};

/** The campaigns the signed-in user may report on. */
export const searchCampaigns = async (baseUrl, tenantId) => {
  const token = Digit.UserService.getUser()?.access_token;
  const [response, names] = await Promise.all([
    Digit.CustomService.getResponse({
      url: `${baseUrl}/meta/context/_search`,
      body: { criteria: { tenantId }, limit: 100 },
      headers: { "auth-token": token },
      useCache: false,
    }),
    campaignNames(tenantId),
  ]);
  return (response?.contexts || []).map((context) => toCampaign(context, names));
};
