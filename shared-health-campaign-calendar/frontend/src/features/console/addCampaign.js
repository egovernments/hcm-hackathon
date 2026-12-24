/**
 * Rules of "Add Campaign", apart from the screens (design prototype Connect.tsx): the empty draft, each step's
 * checks, the places picked level by level, and what the calendar service takes (POST /v1/clash/_check,
 * POST /v1/campaign/addToCalendar, /v1/connectors). Disease groups and campaign types come from master-data.
 */
import { masterData } from "../../config/masterData";

/** The questions when adding details manually, in order (the DIGIT Stepper's steps). */
export const STEPS = ["start", "type", "length", "more"];

/** Lengths offered as cards, in days; any other number can be typed. */
export const LENGTHS = [1, 3, 5, 7, 14, 30];
const MAX_DAYS = 999;

/** Events the events table starts with; the partner can remove them and add their own. */
export const PRESET_EVENTS = [
  "SHCC_AC_EVENT_PLANNING",
  "SHCC_AC_EVENT_TRAINING",
  "SHCC_AC_EVENT_DELIVERY",
];

/** Levels of boundaries under the country that can be picked. */
export const MAX_LEVELS = 4;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Disease groups that can be chosen, in their order. */
export const diseaseGroups = () =>
  masterData.DiseaseGroups.filter((d) => d.active !== false).sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  );
export const diseaseGroupOf = (code) =>
  masterData.DiseaseGroups.find((d) => d.code === code) || null;

/** Campaign types of one disease group: [{ code, name }]. None until a group is chosen. */
export const typesFor = (disease) =>
  disease
    ? masterData.CampaignTypes.filter(
        (x) => x.active !== false && x.disease === disease,
      )
    : [];

/** One campaign type by its code. */
export const typeOf = (code) =>
  masterData.CampaignTypes.find((x) => x.code === code) || null;

/** Today as YYYY-MM-DD, in the partner's own time zone. */
export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** The events table as it starts: the three preset events, no dates. */
export const presetEvents = () =>
  PRESET_EVENTS.map((key, i) => ({
    id: i + 1,
    key,
    name: "",
    start: "",
    end: "",
  }));

/** A new row of the partner's own, after the others. */
export const ownEvent = (events) => ({
  id: Math.max(0, ...events.map((e) => e.id)) + 1,
  key: null,
  name: "",
  start: "",
  end: "",
});

export const emptyDraft = () => ({
  disease: "",
  type: "",
  // The partner's own name for the campaign; empty: it is named after its type.
  name: "",
  // An ongoing campaign: it has started already, so its start date is not after today.
  running: false,
  start: "",
  end: "",
  showEvents: false,
  events: presetEvents(),
  // { key, name } from the area list, or { key: "", name } when typed (no area list).
  country: null,
  // picks[n]: the boundaries picked at level n + 1, as the area list gives them: [{ key, name, path }].
  picks: [],
  stage: "",
});

/** The most characters of a campaign's name. */
export const MAX_NAME = 200;

/** What the campaign is called: the partner's name for it, else its type. */
export const nameOf = (d) => d.name.trim() || typeOf(d.type)?.name || d.type;

/** A disease group chosen: the type stays when it belongs to that group; a group's only type is chosen with it. */
export const pickDisease = (d, disease) => {
  const types = typesFor(disease);
  const kept = types.some((x) => x.code === d.type) ? d.type : "";
  return { ...d, disease, type: types.length === 1 ? types[0].code : kept };
};

/** The last day of a campaign of n days that starts on `start`. */
export const endAfter = (start, n) =>
  new Date((isoDay(start) + n - 1) * 86400000).toISOString().slice(0, 10);

/** How many days the draft runs; null until both dates are known. */
export const lengthOf = (d) =>
  ISO.test(d.start) && ISO.test(d.end) && d.end >= d.start
    ? daysBetween(d.start, d.end)
    : null;

/** A length chosen: it sets the end date. Anything that is not a number of days clears it. */
export const pickLength = (d, n) => ({
  ...d,
  end:
    ISO.test(d.start) && Number.isInteger(n) && n >= 1 && n <= MAX_DAYS
      ? endAfter(d.start, n)
      : "",
});

/** A start date chosen: the campaign keeps its length. An end date that no longer fits is cleared. */
export const pickStart = (d, start) => {
  const n = lengthOf(d);
  if (n && ISO.test(start)) return pickLength({ ...d, start }, n);
  return { ...d, start, end: d.end && start && d.end < start ? "" : d.end };
};

/** The first and last days the start date can be: an ongoing campaign's is today at the latest, a new one's at the earliest. */
export const startLimits = (d, today) =>
  d.running ? { max: today } : { min: today };

/** An ongoing campaign still runs, so it cannot have ended before today. */
export const endsTooEarly = (d, end, today) => d.running && end < today;

/** Upcoming or ongoing chosen: a start date on the wrong side of today is cleared, with the end date. */
export const pickRunning = (d, running, today) => {
  const next = { ...d, running };
  const { min, max } = startLimits(next, today);
  const fits = !d.start || ((!min || d.start >= min) && (!max || d.start <= max));
  return fits ? next : { ...next, start: "", end: "" };
};

/** An end date chosen: days before the start are not taken. */
export const pickEnd = (d, end) =>
  d.start && end && end < d.start ? d : { ...d, end };

/** The events table without the rows left empty. A preset row counts once it has a date. */
export const filledEvents = (d) =>
  d.showEvents
    ? d.events.filter((e) => e.start || e.end || (!e.key && e.name.trim()))
    : [];

/** The campaign has started: its start date is today or earlier. Its stage is then Ongoing. */
export const hasStarted = (d, today) => ISO.test(d.start) && d.start <= today;

/** PLANNED, CONFIRMED or ONGOING: what the Stage step shows. */
export const stageNow = (d, today) =>
  hasStarted(d, today) ? "ONGOING" : d.stage;

/** What the service takes: PLANNED or CONFIRMED (it works Ongoing out from the dates itself). */
export const stageToSend = (d, today) =>
  hasStarted(d, today) ? "CONFIRMED" : d.stage;

/** Boundaries picked at level n change: everything picked under a boundary no longer picked goes too. */
export const setLevel = (picks, n, list) => {
  const next = [...picks.slice(0, n), list];
  for (let m = n + 1; m < picks.length; m += 1) {
    const above = next[m - 1];
    next.push(
      (picks[m] || []).filter((a) =>
        above.some((p) => a.key.startsWith(`${p.key}/`)),
      ),
    );
  }
  while (next.length && !next[next.length - 1].length) next.pop();
  return next;
};

/** The boundaries picked with nothing picked under them: the campaign's places. */
export const deepest = (picks) => {
  const all = picks.flat();
  return all.filter((a) => !all.some((b) => b.key.startsWith(`${a.key}/`)));
};

/** Every boundary ticked, at every level, added up (as the summary counts them). */
export const pickedCount = (picks) => picks.flat().length;

/** "Nigeria / Plateau / Jos North" to ["Nigeria", "Plateau", "Jos North"]. A name can hold a slash itself (Itas/Gadau). */
export const toPath = (text) =>
  String(text)
    .split(" / ")
    .map((p) => p.trim())
    .filter(Boolean);

/** Midday UTC of a calendar date: the same calendar day in any time zone the service may use. */
export const dayMs = (iso) =>
  Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    12,
  );

/** A calendar date (YYYY-MM-DD) as the calendar views count days. */
export const isoDay = (iso) => Math.floor(dayMs(iso) / 86400000);

/** Days from start to end, both counted. */
export const daysBetween = (start, end) => isoDay(end) - isoDay(start) + 1;

/**
 * The checks of one step: { field: [messageKey, values] }. Empty when the step is fine. `eventName(ev)` names an
 * event in its messages. `more` knows whether the country lists boundaries (levelOne) and whether countries are listed.
 */
export const checkStep = (
  step,
  d,
  today,
  { levelOne = false, countryListed = true, eventName = () => "" } = {},
) => {
  const e = {};
  if (step === "type") {
    if (!d.disease) e.disease = ["SHCC_AC_ERR_DISEASE"];
    if (!d.type) e.type = ["SHCC_AC_ERR_TYPE"];
  }
  if (step === "start") {
    if (!ISO.test(d.start)) e.start = ["SHCC_AC_ERR_START"];
    else if (d.running && d.start > today)
      e.start = ["SHCC_AC_ERR_START_AFTER"];
    else if (!d.running && d.start < today)
      e.start = ["SHCC_AC_ERR_START_BEFORE"];
  }
  if (step === "length") {
    if (!ISO.test(d.end)) e.end = ["SHCC_AC_ERR_END"];
    else if (ISO.test(d.start) && d.end < d.start)
      e.end = ["SHCC_AC_ERR_END_BEFORE"];
    else if (endsTooEarly(d, d.end, today)) e.end = ["SHCC_AC_ERR_END_PAST"];
  }
  if (step === "more") {
    if (!d.country || !String(d.country.name || "").trim())
      e.country = [
        countryListed ? "SHCC_AC_ERR_COUNTRY" : "SHCC_AC_ERR_COUNTRY_TYPED",
      ];
    else if (levelOne && !(d.picks[0] || []).length)
      e["level-0"] = ["SHCC_AC_ERR_FIRST_LEVEL"];
    if (!stageNow(d, today)) e.stage = ["SHCC_AC_ERR_STAGE"];
    let earlier = null; // the latest-starting of the preset events above, which come in order: planning, training, delivery
    filledEvents(d).forEach((ev) => {
      const k = `ev-${ev.id}`;
      const name = eventName(ev);
      if (!ev.key && !ev.name.trim()) e[k] = ["SHCC_AC_ERR_EVENT_NAME"];
      else if (!ISO.test(ev.start) || !ISO.test(ev.end))
        e[k] = ["SHCC_AC_ERR_EVENT_DATES", { name }];
      else if (ev.end < ev.start) e[k] = ["SHCC_AC_ERR_EVENT_END", { name }];
      else if (
        ISO.test(d.start) &&
        ISO.test(d.end) &&
        (ev.start < d.start || ev.end > d.end)
      )
        e[k] = ["SHCC_AC_ERR_EVENT_OUTSIDE", { name }];
      else if (ev.key && earlier && ev.start < earlier.start)
        e[k] = [
          "SHCC_AC_ERR_EVENT_ORDER",
          { name, before: eventName(earlier) },
        ];
      if (ev.key && ISO.test(ev.start) && (!earlier || ev.start > earlier.start))
        earlier = ev;
    });
  }
  return e;
};

/**
 * The draft as the service's CampaignDetails. `eventName(ev)` gives an
 * event's words (the preset's name, or the partner's own). No boundary picked: the whole country.
 */
export const toDetails = (d, { organisation = "", today, eventName }) => {
  const places = deepest(d.picks);
  const country = String(d.country?.name || "").trim();
  const out = {
    campaignName: nameOf(d),
    projectType: d.type,
    startDate: dayMs(d.start),
    endDate: dayMs(d.end),
    areas: places.length
      ? places.map((a) => ({ path: toPath(a.path) }))
      : [{ path: [country] }],
    sourceSystem: "MANUAL",
    stage: stageToSend(d, today),
  };
  if (organisation.trim()) out.organisationName = organisation.trim();
  const events = filledEvents(d);
  if (events.length)
    out.activities = events.map((ev) => ({
      what: eventName(ev),
      startDate: dayMs(ev.start),
      endDate: dayMs(ev.end),
    }));
  return out;
};

/* ---------- another platform (DHIS2) ---------- */

/** Platforms under "Connect another platform", in the prototype's order. */
export const REMOTES = ["DHIS2", "COMMCARE", "REVEAL"];

/**
 * Where and when to look on the other platform. The service takes each program's dates from its first and last
 * activity inside the from/to window, so the window is asked for: without it a program that has run for years
 * would become a campaign spanning all of them. By default: the first of this month to the end of the third
 * month after.
 */
export const emptyConnection = (today = new Date()) => {
  const y = today.getFullYear();
  const m = today.getMonth();
  return {
    url: "",
    how: "password",
    username: "",
    password: "",
    token: "",
    from: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(y, m + 4, 0)).toISOString().slice(0, 10),
  };
};

/** The sign-in as the service's Connection: username and password, or a personal access token. */
export const toConnection = (c) => {
  const url = c.url.trim();
  return c.how === "token"
    ? { url, token: c.token.trim() }
    : { url, username: c.username.trim(), password: c.password };
};

/** What is missing from the sign-in and the window: { field: [messageKey] }. The service takes https:// only. */
export const checkConnection = (c) => {
  const e = {};
  if (!/^https:\/\/\S+$/i.test(c.url.trim())) e.url = ["SHCC_AC_ERR_URL"];
  if (c.how === "token") {
    if (!c.token.trim()) e.token = ["SHCC_AC_ERR_TOKEN"];
  } else {
    if (!c.username.trim()) e.username = ["SHCC_AC_ERR_USERNAME"];
    if (!c.password) e.password = ["SHCC_AC_ERR_PASSWORD"];
  }
  if (!ISO.test(c.from || "")) e.from = ["SHCC_AC_ERR_FROM"];
  if (!ISO.test(c.to || "")) e.to = ["SHCC_AC_ERR_TO"];
  else if (ISO.test(c.from || "") && c.to < c.from)
    e.to = ["SHCC_AC_ERR_END_BEFORE"];
  return e;
};

/** The window as the service takes it. The service reads each as a calendar day in its own time zone, both days included. */
export const toWindow = (c) => ({
  fromDate: dayMs(c.from),
  toDate: dayMs(c.to),
});

/** The service's connector errors as messages; anything else is null (show the service's own message). */
const CONNECTOR_ERRORS = {
  CONNECTOR_SIGN_IN_FAILED: "SHCC_AC_ERR_SIGN_IN_FAILED",
  CONNECTOR_UNREACHABLE: "SHCC_AC_ERR_UNREACHABLE",
  INVALID_CONNECTION: "SHCC_AC_ERR_CONNECTION",
  INVALID_DATES: "SHCC_AC_ERR_WINDOW",
  PLATFORM_NOT_SUPPORTED: "SHCC_AC_ERR_NOT_SUPPORTED",
};
export const connectorErrorKey = (e) => CONNECTOR_ERRORS[e?.code] || null;

/** A program found on the platform can be picked unless it is already on the calendar or could not be read. */
export const canPick = (p) =>
  p.action !== "ALREADY_IN_CALENDAR" && p.action !== "FAILED";

/** The choices picked programs still need: { programId: [messageKey] }. */
export const checkPrograms = (found, picked, choices) => {
  const e = {};
  found
    .filter((p) => picked.includes(p.programId))
    .forEach((p) => {
      const c = choices[p.programId] || {};
      if (p.action === "NEEDS_TYPE" && !c.campaignType)
        e[p.programId] = ["SHCC_AC_ERR_PROGRAM_TYPE"];
      if (p.action === "NEEDS_DATES") {
        if (!ISO.test(c.start || "") || !ISO.test(c.end || ""))
          e[p.programId] = ["SHCC_AC_ERR_PROGRAM_DATES"];
        else if (c.end < c.start) e[p.programId] = ["SHCC_AC_ERR_END_BEFORE"];
      }
    });
  return e;
};

/** The picked programs, with the partner's choices, as the service's programs. */
export const toPrograms = (found, picked, choices) =>
  found
    .filter((p) => picked.includes(p.programId))
    .map((p) => {
      const c = choices[p.programId] || {};
      const out = { id: p.programId };
      if (c.campaignType) out.campaignType = c.campaignType;
      if (p.action === "NEEDS_DATES" && c.start && c.end) {
        out.startDate = dayMs(c.start);
        out.endDate = dayMs(c.end);
      }
      return out;
    });
