/** Which campaign the screen opens with, and the addresses that carry a campaign from page to page. */

/**
 * The campaign the user picked here, else the one with the number a link brought, else the first.
 * A number that fits none gives none: the user then chooses, and is never shown another campaign's reports.
 */
export const pickContext = (contexts, { picked, number }) => {
  if (picked) return contexts.find((item) => item.contextId === picked);
  // An empty number is a link whose campaign has none, not a visit without a link.
  if (typeof number === "string") return contexts.find((item) => item.campaignNumber === number);
  return contexts[0];
};

/** A dashboard page about one campaign. */
export const campaignLink = (page, number, name) =>
  `/${window.contextPath}/employee/dss/${page}?${new URLSearchParams({ campaignNumber: number || "", campaignName: name || "" })}`;
