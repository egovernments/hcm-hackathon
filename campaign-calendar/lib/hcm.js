import { config } from "./config.js";
import { categoryFromHcm, hcmTypeOf } from "./categories.js";
import { dayInZone, isDay, momentInZone } from "./dates.js";

const PAGE = 100;
const STATUS = { drafted: "planned", creating: "planned", created: "confirmed", failed: "planned", cancelled: "cancelled" };

/** Turns one HCM campaign, exactly as project-factory returns it, into the common record. */
export const fromHcm = (c, { timeZone, districtLevel, districts: known }) => {
  if (!c.startDate || !c.endDate || !c.campaignName) return null;
  const boundaries = c.boundaries || [];
  const level = districtLevel.toLowerCase();
  let districts = boundaries.filter((b) => String(b.type).toLowerCase() === level).map((b) => b.code);
  // A campaign for a whole state or country lists only that boundary: take the districts inside it
  if (!districts.length) {
    const whole = new Set(boundaries.filter((b) => b.includeAllChildren).map((b) => b.code));
    districts = known.filter((d) => d.within?.some((code) => whole.has(code))).map((d) => d.code);
  }
  const start = dayInZone(c.startDate, timeZone), end = dayInZone(c.endDate, timeZone);
  if (!isDay(start) || !isDay(end) || end < start) return null;
  return { reference: referenceOf(c), name: c.campaignName, category: categoryFromHcm(c.projectType), start, end, status: STATUS[c.status] || "planned", source: "HCM", districts: [...new Set(districts)] };
};

/** Signs in, and returns a function that calls HCM as that user. */
export const connect = async (hcm) => {
  const call = async (path, init) => {
    const res = await fetch(hcm.baseUrl + path, { ...init, method: "POST", signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw Object.assign(new Error(`HCM answered ${res.status} for ${path.split("?")[0]}`), { status: res.status, codes: ((await res.json().catch(() => null))?.Errors || []).map((x) => x.code) });
    return res.json();
  };
  const login = await call("/user/oauth/token", {
    // The public client id that every DIGIT web app sends: "egov-user-client" with no secret
    headers: { authorization: `Basic ${Buffer.from("egov-user-client:").toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: hcm.username, password: hcm.password, tenantId: hcm.tenantId, userType: "EMPLOYEE", scope: "read", grant_type: "password" }),
  });
  return (path, body) => call(path, { headers: { "content-type": "application/json" }, body: JSON.stringify({ RequestInfo: { apiId: "Rainmaker", authToken: login.access_token, userInfo: login.UserRequest, msgId: `${Date.now()}|en_IN` }, ...body }) });
};
const readTree = (post, hcm) => post(`/boundary-service/boundary-relationships/_search?tenantId=${encodeURIComponent(hcm.tenantId)}&hierarchyType=${encodeURIComponent(hcm.hierarchyType)}&includeChildren=true`, {}).then((r) => r.TenantBoundary?.[0]?.boundary || []);

export const fetchHcm = async (hcm = config.hcm) => {
  const post = await connect(hcm);
  const tree = await readTree(post, hcm);
  const messages = await post(`/localization/messages/v1/_search?module=hcm-boundary-${encodeURIComponent(hcm.hierarchyType.toLowerCase())}&locale=en_IN&tenantId=${encodeURIComponent(hcm.tenantId)}`, {}).catch(() => ({}));
  const names = new Map((messages.messages || []).map((m) => [m.code, m.message]));
  const districts = [];
  const walk = (node, state, within) => {
    const here = /^(state|province)$/i.test(node.boundaryType) ? names.get(node.code) || node.code : state;
    if (node.boundaryType.toLowerCase() === hcm.districtLevel.toLowerCase()) districts.push({ code: node.code, name: names.get(node.code) || node.code, state: here, within });
    else (node.children || []).forEach((child) => walk(child, here, [...within, node.code]));
  };
  tree.forEach((node) => walk(node, "", []));
  // An empty answer is a fault, not "every campaign is gone": keep the last good copy
  if (!districts.length) throw new Error("HCM returned no districts");

  const campaigns = [];
  const search = (extra) => post("/project-factory/v1/project-type/search", { CampaignDetails: { tenantId: hcm.tenantId, isActive: true, ...extra, pagination: { sortBy: "id", sortOrder: "asc", limit: PAGE, offset: campaigns.length } } });
  // Dates changed after launch are saved on HCM's project, so ask for those. An older HCM refuses fields it does not know
  const ways = [{ isOverrideDatesFromProject: true, includeBoundaries: true }, { isOverrideDatesFromProject: true }, {}];
  let page;
  do {
    // isActive makes this a valid search on its own; id order keeps the pages stable
    try { page = (await search(ways[0])).CampaignDetails; } catch (e) {
      if (e.status !== 400 || ways.length === 1) throw e;
      ways.shift();
      page = null;
      continue;
    }
    if (!Array.isArray(page)) throw new Error("HCM returned no campaign list");
    campaigns.push(...page);
  } while (!page || page.length === PAGE);
  return { districts, campaigns };
};

/** HCM will not take this campaign as it is. The message says what to do about it. */
export class HcmRefused extends Error {}

/**
 * Creates a draft in HCM, and returns its campaign number. Always a draft: starting it is done in HCM.
 * The draft carries our campaign's id. If an earlier try reached HCM but its answer was lost, that draft is used.
 */
export const createHcmDraft = async (campaign, timeZone, hcm = config.hcm) => {
  const { tenantId, hierarchyType } = hcm, projectType = hcmTypeOf(campaign.category);
  const post = await connect(hcm);
  const [tree, types, same] = await Promise.all([
    readTree(post, hcm),
    post("/mdms-v2/v2/_search", { MdmsCriteria: { tenantId, schemaCode: "HCM-PROJECT-TYPES.projectTypes", limit: 100 } }),
    post("/project-factory/v1/project-type/search", { CampaignDetails: { tenantId, isActive: true, campaignName: campaign.name, pagination: { sortBy: "createdTime", sortOrder: "desc", limit: PAGE, offset: 0 } } }),
  ]);
  const earlier = (same.CampaignDetails || []).find((c) => c.additionalDetails?.sharedCalendarId === campaign.id);
  if (earlier) return earlier.campaignNumber;
  const type = (types.mdms || []).find((x) => x.isActive && x.data.code === projectType)?.data;
  if (!type) throw new HcmRefused(`HCM is not set up for ${campaign.category} campaigns`);

  // HCM wants every level from the country down to each district
  const boundaries = new Map(), wanted = new Set(campaign.districts);
  const walk = (node, above) => {
    const path = [...above, node];
    if (wanted.delete(node.code)) path.forEach((n, i) => boundaries.set(n.code, { code: n.code, name: n.code, type: n.boundaryType, isRoot: i === 0, ...(i ? { parent: path[i - 1].code } : {}), includeAllChildren: n === node }));
    else (node.children || []).forEach((child) => walk(child, path));
  };
  tree.forEach((node) => walk(node, []));
  if (wanted.size || !boundaries.size) throw new HcmRefused("HCM does not have every district of this campaign");

  const draft = {
    action: "draft", tenantId, hierarchyType, parentId: null, campaignName: campaign.name, projectType, isActive: true, resources: [], deliveryRules: [], boundaries: [...boundaries.values()],
    startDate: momentInZone(campaign.start, "00:00:00", timeZone), endDate: momentInZone(campaign.end, "23:59:59", timeZone),
    additionalDetails: { key: 2, cycleData: { cycleData: [], cycleConfgureDate: {} }, isUnifiedCampaign: true, beneficiaryType: type.beneficiaryType, sharedCalendarId: campaign.id },
  };
  let created;
  try { created = (await post("/project-factory/v1/project-type/create", { CampaignDetails: draft })).CampaignDetails; } catch (e) {
    if (e.codes?.includes("CAMPAIGN_NAME_ERROR")) throw new HcmRefused(`HCM already has a campaign called "${campaign.name}". Its owner can rename this one, then you can try again.`);
    throw e;
  }
  if (!created?.campaignNumber) throw new Error("HCM returned no campaign number");
  return created.campaignNumber;
};

const referenceOf = (c) => c.campaignNumber || c.id;
/**
 * Saves an HCM snapshot. A campaign that has gone from HCM is marked cancelled, not deleted. When the caller
 * keeps a `missing` set, that takes two reads in a row, so one bad answer does not announce a cancellation.
 * A partner's campaign that became an HCM draft keeps its own record, which then follows HCM.
 */
export const applyHcm = (store, { districts, campaigns: all }, { exclude = null, missing = null, ...options }) => {
  const linked = new Map(store.linkedToHcm().map((l) => [l.reference, l.id]));
  const campaigns = exclude ? all.filter((c) => linked.has(referenceOf(c)) || !exclude.test(c.campaignName || "")) : all;
  store.saveDistricts(districts);
  const org = store.systemOrg("HCM");
  const records = campaigns.map((c) => fromHcm(c, { ...options, districts })).filter(Boolean);
  const seen = new Set(records.map((r) => r.reference));
  // A linked campaign that HCM still lists, but without dates, stays as it was
  campaigns.map(referenceOf).filter((reference) => linked.has(reference)).forEach((reference) => seen.add(reference));
  const goneAgain = (reference) => { if (missing && !missing.has(reference)) { missing.add(reference); return false; } return true; };
  const counts = { created: 0, updated: 0, unchanged: 0, skipped: campaigns.length - records.length, removed: 0, hidden: all.length - campaigns.length };
  store.transaction(() => {
    records.forEach((r) => {
      const id = linked.get(r.reference);
      if (id && r.status === "cancelled") { store.leaveHcm(id); counts.removed++; } else counts[id ? store.followHcm(id, r) : store.saveCampaign(org.id, r).result]++;
    });
    // Hidden is not cancelled: drop our copy without telling anyone
    if (exclude) all.filter((c) => !campaigns.includes(c)).forEach((c) => store.run("DELETE FROM campaigns WHERE org_id = ? AND reference = ?", org.id, referenceOf(c)));
    // Their overlaps go too: hiding a campaign must not count as having acted on them
    if (exclude) store.run("DELETE FROM overlaps WHERE substr(key, 1, instr(key, '|') - 1) NOT IN (SELECT id FROM campaigns) OR substr(key, instr(key, '|') + 1) NOT IN (SELECT id FROM campaigns)");
    seen.forEach((reference) => missing?.delete(reference));
    store.all("SELECT id, reference FROM campaigns WHERE org_id = ? AND status <> 'cancelled'", org.id).filter((r) => !seen.has(r.reference)).forEach((r) => {
      if (!goneAgain(r.reference)) return;
      store.run("UPDATE campaigns SET status = 'cancelled', updated = ? WHERE id = ?", Date.now(), r.id);
      counts.removed++;
    });
    linked.forEach((id, reference) => {
      if (seen.has(reference) || !goneAgain(reference)) return;
      store.leaveHcm(id);
      counts.removed++;
    });
  });
  return counts;
};
