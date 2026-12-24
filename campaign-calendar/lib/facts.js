import { connect } from "./hcm.js";
import { config } from "./config.js";
import { dayInZone, daysBetween } from "./dates.js";

const PAGE = 100, MAX_PROJECTS = 5000;
/** A visit counts as done with either of these, depending on the kind of campaign. */
const DONE = ["ADMINISTRATION_SUCCESS", "DELIVERED"];
const BEHIND = 0.2, HALFWAY = 0.5;

/** Well behind: at least half of the days have gone, and the share reached is 20 points or more below that. */
export const progressOf = ({ done, target, start, end, today }) => {
  const total = daysBetween(start, end) + 1, gone = Math.min(total, daysBetween(start, today) + 1);
  const reached = done / target;
  return { percent: Math.min(100, Math.round(reached * 100)), daysLeft: Math.max(0, total - gone), late: gone / total >= HALFWAY && gone / total - reached >= BEHIND - 1e-9 };
};

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const shared = (a, b) => [...a].filter((x) => b.has(x));

/**
 * What HCM knows about campaigns that have been launched, from its project service:
 *   details  for each campaign: people or households to reach, dates and progress, by district
 *   pairs    for two campaigns in the same district: how many workers and which stores they share
 * Only the number of shared workers leaves this function, never who they are. Each part is read on its own, so
 * a part this HCM user may not read is left out and the rest still works.
 */
export const fetchFacts = async (campaigns, { today, timeZone, hcm = config.hcm, log = console.error }) => {
  const post = await connect(hcm);
  const path = (name, limit, offset = 0) => `/${hcm.projectPath || "health-project"}${name}?tenantId=${encodeURIComponent(hcm.tenantId)}&limit=${limit}&offset=${offset}`;
  const pages = async (name, body, key) => {
    const found = [];
    for (let page; !page || page.length === PAGE;) {
      page = (await post(path(name, PAGE, found.length), body))[key] || [];
      found.push(...page);
      if (found.length > MAX_PROJECTS) throw new Error("too many records");
    }
    return found.filter((x) => !x.isDeleted);
  };
  const off = new Set();
  const part = async (name, read) => {
    if (off.has(name)) return null;
    try { return await read(); } catch (e) {
      log(`HCM ${name} could not be read:`, e.message);
      if (/answered 40[134]/.test(e.message)) off.add(name); // it will say the same for every campaign
      return null;
    }
  };

  const read = [];
  for (const c of campaigns) {
    const projects = await part("projects", () => pages("/v1/_search", { Projects: [{ tenantId: hcm.tenantId, referenceID: c.reference }] }, "Project"));
    if (!projects) continue;
    const detail = { targets: {}, dates: {}, progress: {} }, staff = new Map(), stores = new Map();
    for (const code of c.districts) {
      const top = projects.filter((p) => p.address?.boundary === code);
      if (!top.length) continue;
      const roots = new Set(top.map((p) => p.id));
      const ids = projects.filter((p) => roots.has(p.id) || String(p.projectHierarchy || "").split(".").some((id) => roots.has(id))).map((p) => p.id);
      // HCM has already added up the villages, so the district's own number is the total
      const targets = {};
      top.flatMap((p) => p.targets || []).filter((t) => !t.isDeleted && t.targetNo > 0 && t.beneficiaryType).forEach((t) => { targets[t.beneficiaryType] = (targets[t.beneficiaryType] || 0) + t.targetNo; });
      if (Object.keys(targets).length) detail.targets[code] = targets;
      const [start, end] = top[0].startDate && top[0].endDate ? [dayInZone(top[0].startDate, timeZone), dayInZone(top[0].endDate, timeZone)] : [c.start, c.end];
      if (start !== c.start || end !== c.end) detail.dates[code] = [start, end];

      const people = await part("staff", async () => (await Promise.all(chunks(ids, PAGE).map((projectId) => pages("/staff/v1/_search", { ProjectStaff: { projectId } }, "ProjectStaff")))).flat());
      if (people) staff.set(code, new Set(people.map((x) => x.userId).filter(Boolean)));
      const places = await part("stores", async () => (await Promise.all(chunks(ids, PAGE).map((projectId) => pages("/facility/v1/_search", { ProjectFacility: { projectId } }, "ProjectFacilities")))).flat());
      if (places) stores.set(code, new Set(places.map((x) => x.facilityId).filter(Boolean)));

      // Several rounds of doses count the same people again, so only a campaign with one round can be compared with its target
      const kinds = Object.keys(targets), kind = targets[c.beneficiaryType] ? c.beneficiaryType : kinds.length === 1 ? kinds[0] : null;
      if (kind && (c.cycles || 1) === 1 && start <= today && end >= today) {
        const done = await part("progress", async () => (await Promise.all(chunks(ids, PAGE).flatMap((projectId) => DONE.map((status) => post(path("/task/v1/_search", 1), { Task: { projectId, status } }))))).reduce((n, r) => n + (Number(r.TotalCount) || 0), 0));
        if (done !== null) detail.progress[code] = { done, target: targets[kind], start, end };
      }
    }
    read.push({ reference: c.reference, detail, staff, stores });
  }
  if (campaigns.length && !read.length) return null; // nothing could be read: keep what we had

  const pairs = [];
  read.forEach((a, i) => read.slice(i + 1).forEach((b) => {
    const union = (kind) => [...new Set([...a[kind].keys()].filter((d) => b[kind].has(d)).flatMap((d) => shared(a[kind].get(d), b[kind].get(d))))];
    const workers = union("staff").length, stores = union("stores");
    if (workers || stores.length) pairs.push({ a: a.reference, b: b.reference, staff: workers, stores });
  }));
  const wanted = [...new Set(pairs.flatMap((p) => p.stores))];
  const names = new Map(wanted.length ? ((await part("store names", async () => (await Promise.all(chunks(wanted, PAGE).map((id) => post(`/facility/v1/_search?tenantId=${encodeURIComponent(hcm.tenantId)}&limit=${PAGE}&offset=0`, { Facility: { id } })))).flatMap((r) => r.Facilities || []))) || []).map((f) => [f.id, f.name]) : []);
  return {
    details: read.map(({ reference, detail }) => ({ reference, detail })),
    pairs: pairs.map((p) => ({ ...p, storeCount: p.stores.length, stores: p.stores.map((id) => names.get(id)).filter(Boolean).sort() })),
  };
};
