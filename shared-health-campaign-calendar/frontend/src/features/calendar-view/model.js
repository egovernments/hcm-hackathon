/**
 * The calendar view's campaign model and the rules shared by every view:
 * disease groups, sources, status, search and calendar exports.
 *
 * A campaign here is:
 *   { id, code, name, countryKey, disease, intervention, organisation, source, sourceSystem,
 *     stage: "planned" | "confirmed", rounds: [{ s, e }] (day numbers), areas: string[],
 *     areaCount, campaignNumber, planUrl, reported?: [{ s, e, what }] }
 */
import { isoOf } from "./dates";

/** Disease groups, the prototype's colours. "other" holds anything that matches none of them. */
export const DISEASES = Object.freeze([
  { key: "polio", label: "SHCC_DISEASE_POLIO", short: "SHCC_DISEASE_POLIO_SHORT", colour: "#1D6FB8", tint: "#E6F0FA", map: "#5aa9e6" },
  { key: "measles", label: "SHCC_DISEASE_MEASLES", short: "SHCC_DISEASE_MEASLES_SHORT", colour: "#B4237A", tint: "#FBE9F3", map: "#e77bb6" },
  { key: "malaria", label: "SHCC_DISEASE_MALARIA", short: "SHCC_DISEASE_MALARIA_SHORT", colour: "#0F7B5F", tint: "#E3F4EE", map: "#3fb58e" },
  { key: "ntd", label: "SHCC_DISEASE_NTD", short: "SHCC_DISEASE_NTD_SHORT", colour: "#6B46A8", tint: "#F0EBF8", map: "#9b82db" },
  { key: "vita", label: "SHCC_DISEASE_VITA", short: "SHCC_DISEASE_VITA_SHORT", colour: "#9A5200", tint: "#FCF0E1", map: "#eab04f" },
  { key: "other", label: "SHCC_DISEASE_OTHER", short: "SHCC_DISEASE_OTHER_SHORT", colour: "#4B5154", tint: "#EEF0F1", map: "#a7b0b5" },
]);
export const diseaseOf = (key) => DISEASES.find((d) => d.key === key) || DISEASES[DISEASES.length - 1];

// Checked in this order: "Vitamin A and deworming" is a vitamin A campaign.
const DISEASE_WORDS = [
  ["polio", /polio|\b[nb]?opv\d?\b|\bipv\b/],
  ["measles", /measles|rubella|\bmr\b|\bmmr\b|\bmcv\d?\b/],
  ["vita", /vitamin\s*a|\bvit\s*a\b|\bvas\b/],
  ["malaria", /malaria|\bsmc\b|\bitn\b|\bllin|bed\s*-?nets?|\birs\b|\br21\b|rts,?s/],
  ["ntd", /\bntds?\b|deworm|albendazole|mebendazole|ivermectin|praziquantel|azithromycin|trachoma|schisto|lymphatic|\blf\b|oncho|filaria/],
];

/**
 * Disease group of campaign-calendar-service's campaign type codes (its calendar_campaign_type list).
 * The code decides when it is known: word matching would read the SMC alias "MR-DN" as measles-rubella.
 */
const TYPE_DISEASE = Object.freeze({
  SMC: "malaria",
  BEDNET: "malaria",
  IRS: "malaria",
  POLIO: "polio",
  MEASLES_RUBELLA: "measles",
  VITAMIN_A: "vita",
  DEWORMING: "ntd",
  NTD_ONCHO: "ntd",
  NTD_LF: "ntd",
  NTD_SCHISTO: "ntd",
  YELLOW_FEVER: "other",
  MENINGITIS: "other",
  CHOLERA: "other",
});
export const diseaseForType = (code) => TYPE_DISEASE[String(code || "").trim().toUpperCase()] || null;

/** Disease group from whatever describes the campaign (type name, tags, name). */
export const diseaseFor = (...texts) => {
  const text = texts.flat().filter(Boolean).join(" ").toLowerCase().replace(/_/g, " ");
  const hit = DISEASE_WORDS.find(([, re]) => re.test(text));
  return hit ? hit[0] : "other";
};

/** Where a campaign is run. "paper" is entered by hand (non-digital). */
export const SOURCES = Object.freeze([
  { key: "hcm", label: "SHCC_SOURCE_NAME_HCM", short: "SHCC_SOURCE_SHORT_HCM" },
  { key: "dhis2", label: "SHCC_SOURCE_NAME_DHIS2", short: "SHCC_SOURCE_NAME_DHIS2" },
  { key: "commcare", label: "SHCC_SOURCE_NAME_COMMCARE", short: "SHCC_SOURCE_NAME_COMMCARE" },
  { key: "reveal", label: "SHCC_SOURCE_NAME_REVEAL", short: "SHCC_SOURCE_NAME_REVEAL" },
  { key: "other", label: "SHCC_SOURCE_NAME_OTHER", short: "SHCC_SOURCE_NAME_OTHER" },
  { key: "paper", label: "SHCC_SOURCE_NAME_PAPER", short: "SHCC_SOURCE_SHORT_PAPER" },
]);
export const sourceOf = (key) => SOURCES.find((s) => s.key === key) || SOURCES.find((s) => s.key === "other");

/** Source from the calendar service's sourceSystem, following its own SourceKind rules. */
export const sourceFor = (sourceSystem) => {
  const s = String(sourceSystem || "").trim().toUpperCase();
  if (s === "" || s === "HCM") return "hcm";
  if (["MANUAL", "PAPER", "FORM", "SELF_REPORTED", "CALENDAR"].includes(s)) return "paper";
  if (s === "DHIS2") return "dhis2";
  if (s === "COMMCARE") return "commcare";
  if (s === "REVEAL") return "reveal";
  return "other";
};

/** HCM calls its rounds cycles. */
export const roundWord = (c) => (c.source === "hcm" ? "SHCC_CYCLE_N" : "SHCC_ROUND_N");

/** What a card calls a campaign: its kind ("Polio vaccination"), as the prototype does; else its own name. */
export const titleOf = (c) => c.intervention || c.name;

/**
 * Tag on a card in the day and week views, for one day of one round:
 * done (the round is over), planned (dates may still change), live (today), or confirmed.
 */
export const toneOf = (c, day, roundEnd, today) =>
  roundEnd < today ? "done" : statusOf(c, today) === "planned" ? "planned" : day === today ? "live" : "confirmed";

export const TONE_LABEL = Object.freeze({
  done: "SHCC_TONE_DONE",
  planned: "SHCC_STATUS_PLANNED",
  live: "SHCC_STATUS_ONGOING",
  confirmed: "SHCC_STATUS_CONFIRMED",
});

/** Where a day falls in a round: "One day", "Starts today", "Ends today" or "Day 3 of 7". */
export const dayInRound = (t, day, s, e) =>
  s === e
    ? t("SHCC_ONE_DAY")
    : day === s
      ? t("SHCC_STARTS_TODAY")
      : day === e
        ? t("SHCC_ENDS_TODAY")
        : t("SHCC_DAY_N_OF", { n: day - s + 1, total: e - s + 1 });

export const span = (c) => ({
  s: Math.min(...c.rounds.map((r) => r.s)),
  e: Math.max(...c.rounds.map((r) => r.e)),
});

export const isRunningOn = (c, day) => c.rounds.some((r) => r.s <= day && day <= r.e);
export const runningOn = (list, day) => list.filter((c) => isRunningOn(c, day));

/**
 * Ongoing and completed come from the dates; planned and confirmed are the owner's stage.
 * A campaign between two rounds is still ongoing.
 */
export const statusOf = (c, today) => {
  const { s, e } = span(c);
  if (e < today) return "completed";
  if (s <= today) return "ongoing";
  return c.stage === "planned" ? "planned" : "confirmed";
};

export const STATUS_LABEL = Object.freeze({
  planned: "SHCC_STATUS_PLANNED",
  confirmed: "SHCC_STATUS_CONFIRMED",
  ongoing: "SHCC_STATUS_ONGOING",
  completed: "SHCC_STATUS_COMPLETED",
});

/** Keeps campaigns that match every filter. Empty filters match everything. */
export const filterCampaigns = (list, { query = "", organisations = [], sources = [], countries = [], disease = "all" } = {}, describe = () => "") => {
  const needle = query.trim().toLowerCase();
  return list.filter((c) => {
    if (organisations.length && !organisations.includes(c.organisation)) return false;
    if (sources.length && !sources.includes(c.source)) return false;
    if (countries.length && !countries.includes(c.countryKey)) return false;
    if (disease !== "all" && c.disease !== disease) return false;
    if (!needle) return true;
    const hay = [c.code, c.name, c.intervention, c.organisation, ...(c.areas || []), describe(c)].filter(Boolean).join(" ").toLowerCase();
    return hay.includes(needle);
  });
};

/** One colour per country for the globe: the campaign running today, else the next, else the latest. */
export const countryColours = (list, today) => {
  const out = new Map();
  const byCountry = new Map();
  list.forEach((c) => byCountry.set(c.countryKey, [...(byCountry.get(c.countryKey) || []), c]));
  byCountry.forEach((mine, key) => {
    const now = mine.find((c) => isRunningOn(c, today));
    const next = mine.filter((c) => span(c).e >= today).sort((a, b) => span(a).s - span(b).s)[0];
    const latest = [...mine].sort((a, b) => span(b).e - span(a).e)[0];
    out.set(key, { colour: diseaseOf((now || next || latest).disease).map, live: Boolean(now) });
  });
  return out;
};

/* ---------------- add to my calendar ---------------- */

const icsDate = (day) => isoOf(day).replace(/-/g, "");
const icsText = (s) => String(s).replace(/\\/g, "\\\\").replace(/[,;]/g, (m) => `\\${m}`).replace(/\r?\n/g, "\\n");

/** One event per round, as all-day events (DTEND is the day after the last day). */
export const toIcs = (list, describe, now = new Date()) => {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Shared Health Campaign Calendar//EN", "CALSCALE:GREGORIAN"];
  list.forEach((c) =>
    c.rounds.forEach((r, i) => {
      const text = describe(c, i);
      lines.push(
        "BEGIN:VEVENT",
        `UID:${icsText(c.id)}-${i + 1}@shared-health-campaign-calendar`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(r.s)}`,
        `DTEND;VALUE=DATE:${icsDate(r.e + 1)}`,
        `SUMMARY:${icsText(text.title)}`,
        ...(text.place ? [`LOCATION:${icsText(text.place)}`] : []),
        `DESCRIPTION:${icsText(text.body)}`,
        "END:VEVENT"
      );
    })
  );
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
};

export const googleCalendarUrl = (c, i, text) => {
  const r = c.rounds[i];
  const q = new URLSearchParams({ action: "TEMPLATE", text: text.title, dates: `${icsDate(r.s)}/${icsDate(r.e + 1)}`, details: text.body });
  if (text.place) q.set("location", text.place);
  return `https://calendar.google.com/calendar/render?${q}`;
};

export const outlookCalendarUrl = (c, i, text) => {
  const r = c.rounds[i];
  const q = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: text.title,
    startdt: isoOf(r.s),
    enddt: isoOf(r.e + 1),
    allday: "true",
    body: text.body,
  });
  if (text.place) q.set("location", text.place);
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q}`;
};

/** Saves text as a file in the browser. */
export const download = (name, text, type) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** A campaign's places as a CSV file that opens in Excel (a byte-order mark, quoted cells, CRLF lines). */
export const boundariesCsv = (head, rows) => {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}`;
};

