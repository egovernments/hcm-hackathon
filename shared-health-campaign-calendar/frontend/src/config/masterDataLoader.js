/**
 * The site's master lists from the calendar service first: it keeps them the DIGIT MDMS way in its own database
 * (module "campaign-calendar") and answers like MDMS's v1 search (POST <CALENDAR_API_URL>/v1/mdms/_search). The
 * bundled master-data files are used for any list it cannot give: service down, slow, or without that list. It runs
 * once, before the app starts, so every screen reads the same lists. Nothing is written anywhere.
 */
import { getConfig } from "./appConfig";
import { masterData } from "./masterData";

export const MDMS_MODULE = "campaign-calendar";
const TIMEOUT_MS = 4000;

/** MDMS's records in the bundled files' order, and any new code after them, so the screens look the same. */
export const inBundledOrder = (fromMdms, bundled) => {
  const place = new Map((bundled || []).map((r, i) => [r?.code, i]));
  const rank = (r) => (place.has(r?.code) ? place.get(r.code) : Number.MAX_SAFE_INTEGER);
  return [...fromMdms].sort((a, b) => rank(a) - rank(b) || String(a?.code).localeCompare(String(b?.code)));
};

/**
 * Loads the lists. Returns where they came from: { source: "mdms" | "bundled", lists: [names taken from MDMS] }.
 * Never throws: a failure leaves the bundled lists in place.
 */
export const loadMasterData = async ({ fetchImpl = typeof window !== "undefined" ? window.fetch : undefined,
  timeoutMs = TIMEOUT_MS } = {}) => {
  const names = Object.keys(masterData);
  const api = String(getConfig("CALENDAR_API_URL") || "").replace(/\/+$/, "");
  if (!api || typeof fetchImpl !== "function") return { source: "bundled", lists: [] };
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${api}/v1/mdms/_search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        RequestInfo: {},
        // no tenantId: the service answers for its own tenant
        MdmsCriteria: { moduleDetails: [{ moduleName: MDMS_MODULE, masterDetails: names.map((name) => ({ name })) }] },
      }),
      signal: controller?.signal,
    });
    if (!response?.ok) return { source: "bundled", lists: [] };
    const lists = (await response.json())?.MdmsRes?.[MDMS_MODULE] || {};
    const used = names.filter((name) => Array.isArray(lists[name]) && lists[name].length > 0);
    used.forEach((name) => {
      masterData[name] = Object.freeze(inBundledOrder(lists[name], masterData[name]));
    });
    return { source: used.length ? "mdms" : "bundled", lists: used };
  } catch {
    return { source: "bundled", lists: [] };
  } finally {
    clearTimeout(timer);
  }
};
