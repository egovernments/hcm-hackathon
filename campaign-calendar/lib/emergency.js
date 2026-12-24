// An emergency alert: a coordinator warns everyone in a district at once, with no campaign needed. A person decides and writes it; nothing here detects an outbreak.
import { addDays, isDay, readable } from "./dates.js";

export const KINDS = [["outbreak", "Disease outbreak"], ["flood", "Flood or storm"], ["safety", "Medicine safety problem"], ["other", "Something else"]];
export const SOON = 60; // an organisation is told when it has a campaign there within this many days
export const SHOWN_DAYS = 14, MOST_DAYS = 90; // how long an alert shows unless the coordinator chooses another last day, and the longest
export const REMIND_DAYS = 2; // coordinators hear this many days before an alert goes away

const oneLine = (v, most) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, most);
/** The last day an alert shows. An alert that nobody ends goes away by itself, which does not mean that the emergency is over. */
export const readUntil = (body, today) => {
  const until = body.until === undefined ? addDays(today, SHOWN_DAYS) : String(body.until);
  if (!isDay(until) || until < today || until > addDays(today, MOST_DAYS)) throw new Error(`Show the alert until a day between today and ${readable(addDays(today, MOST_DAYS))}`);
  return until;
};
const readMessage = (body) => String(body.message ?? "").trim().slice(0, 300);
/** Reads what a coordinator filled in. Throws a message for the person. */
export const readEmergency = (body, exists, today) => {
  const kind = String(body.kind ?? ""), title = oneLine(body.title, 60), message = readMessage(body), districts = readDistricts(body, exists);
  if (!KINDS.some(([k]) => k === kind)) throw new Error("Choose what kind of emergency it is");
  if (!title) throw new Error("Write what has happened, in a few words");
  if (!message) throw new Error("Write a message");
  return { kind, title, message, districts, until: readUntil(body, today) };
};
/** A change to an open alert. Districts can only be added: whoever was warned there still has to hear when it is over. */
export const readChange = (e, body, exists, today) => {
  const message = body.message === undefined ? e.message : readMessage(body), added = body.districts === undefined ? [] : body.districts;
  if (!message) throw new Error("Write a message");
  const next = { ...e, message, districts: readDistricts({ districts: [...e.districts, ...(Array.isArray(added) ? added : [])] }, exists), until: readUntil({ until: body.until ?? e.until }, today) };
  return { next, isNew: next.message !== e.message, isWider: next.districts.length > e.districts.length, isLonger: next.until > e.until };
};
export const readDistricts = (body, exists) => {
  const districts = [...new Set((Array.isArray(body.districts) ? body.districts : []).map(String))];
  if (!districts.length || !districts.every(exists)) throw new Error("Choose at least one district");
  return districts;
};

/** Campaigns that are running or start soon in these districts, for each organisation. */
const plansOf = (campaigns, districts, today) => Map.groupBy(campaigns.filter((c) => c.status !== "cancelled" && c.end >= today && c.start <= addDays(today, SOON) && c.districts.some((d) => districts.includes(d))), (c) => c.orgId);

/** Whether an organisation has a campaign there now or soon, so that the notice belongs at the top of its calendar. */
export const concerns = (orgId, campaigns, districts, today) => plansOf(campaigns, districts, today).has(orgId);

/**
 * Everyone to tell: the workers of these districts, organisations with a campaign there soon, and people who follow the district.
 * Each address appears once, so nobody gets the same alert twice.
 */
export const reachOf = ({ districts, today, workers, campaigns, partners, alertEmail, followers }) => {
  const here = workers.filter((w) => districts.includes(w.district)), plans = plansOf(campaigns, districts, today), orgs = partners.filter((p) => plans.has(p.id));
  const seen = new Set(), once = (list) => list.filter(({ email }) => email && !seen.has(email.toLowerCase()) && seen.add(email.toLowerCase()));
  const mail = [
    ...once(here.map((w) => ({ email: w.email, name: w.name }))),
    ...once(orgs.map((o) => ({ email: alertEmail(o.id), name: o.name, campaigns: plans.get(o.id) }))),
    ...once(followers.filter((f) => districts.includes(f.district)).map((f) => ({ email: f.email, name: "" }))),
  ];
  return { workers: here.length, workersWithEmail: here.filter((w) => w.email).length, organisations: orgs.map((o) => o.name), mail };
};
