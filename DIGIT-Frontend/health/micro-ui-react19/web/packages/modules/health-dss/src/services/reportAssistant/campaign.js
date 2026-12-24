/** Which campaign the screen opens with, and the addresses that carry a campaign from page to page. */
import { ReportError } from "./reportService";

const PICKED = "contextId";

/** The campaign an address asks for: the one picked on this page, and the number and name a link brought. */
export const askedCampaign = (search) => {
  const link = new URLSearchParams(search);
  return { picked: link.get(PICKED), number: link.get("campaignNumber"), name: link.get("campaignName") };
};

/** The address with the user's pick, kept there so that a reload opens the same campaign. Two campaigns can share a number, so the id is kept. */
export const withPicked = (search, contextId) => {
  const link = new URLSearchParams(search);
  link.set(PICKED, contextId);
  return `?${link}`;
};

/**
 * The campaign the user picked here, else the one with the number a link brought, else the first.
 * An id or number that fits none gives none: the user then chooses, and is never shown another campaign's reports.
 */
export const pickContext = (contexts, { picked, number }) => {
  if (picked) return contexts.find((item) => item.contextId === picked);
  // An empty number is a link whose campaign has none, not a visit without a link.
  if (typeof number === "string") return contexts.find((item) => item.campaignNumber === number);
  return contexts[0];
};

/**
 * The report a notification is about, in one of the user's campaigns. The service gives the same answer for a
 * report that is gone and one the user may not see, so the screen words both as one.
 */
export const findReport = async (client, tenantId, contexts, id) => {
  const hidden = (correlationId) => new ReportError("REPORT_NOT_VISIBLE", "", correlationId);
  const { run } = await client.run(tenantId, id).catch((error) => {
    throw error.code === "NOT_FOUND" ? hidden(error.correlationId) : error;
  });
  if (!contexts.some((item) => item.contextId === run.contextId)) throw hidden();
  return run;
};

/** The campaign's own list, with a report opened from a notification in front when it is not in it. */
export const withOpened = (runs, opened) => (opened && !runs.some((run) => run.id === opened.id) ? [opened, ...runs] : runs);

/** A dashboard page about one campaign. */
export const campaignLink = (page, number, name) =>
  `/${window.contextPath}/employee/dss/${page}?${new URLSearchParams({ campaignNumber: number || "", campaignName: name || "" })}`;
