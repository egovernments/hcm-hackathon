/**
 * The calendar view's campaign model and the rules shared by every view:
 * disease groups, sources, status, search and calendar exports.
 *
 * A campaign here is:
 *   { id, code, name, countryKey, disease, intervention, organisation, source, sourceSystem,
 *     stage: "planned" | "confirmed", rounds: [{ s, e }] (day numbers), areas: string[],
 *     areaCount, campaignNumber, planUrl, reported?: [{ s, e, what }] }
 */
import { masterData } from "../../config/masterData";
import { isoOf } from "./dates";

/**
 * Disease groups, campaign types, platforms and statuses come from ../master-data (see config/masterData.js):
 * the services keep the codes, the website shows the names and colours. A campaign here keeps a short key
 * per group ("polio", "vita": the group's icon) and per platform ("hcm", "paper": its code in lower case).
 */
const byOrder = (a, b) => a.order - b.order;

/** Disease groups in their order. "other" holds anything that matches none of them. */
export const DISEASES = Object.freeze(
  masterData.DiseaseGroups.filter((g) => g.active)
    .sort(byOrder)
    .map((g) => Object.freeze({ key: g.icon, code: g.code, label: g.labelKey, short: g.shortLabelKey, colour: g.colour, tint: g.tint, map: g.mapColour })),
);
const OTHER_DISEASE = DISEASES.find((d) => d.code === "OTHER");
export const diseaseOf = (key) => DISEASES.find((d) => d.key === key) || OTHER_DISEASE;
const diseaseKeyOfCode = (code) => DISEASES.find((d) => d.code === code)?.key || null;

// Words that name a group when a source gives no known type. Checked in this order: "Vitamin A and deworming" is vitamin A.
const DISEASE_WORDS = [
  ["POLIO", /polio|\b[nb]?opv\d?\b|\bipv\b/],
  ["MEASLES_RUBELLA", /measles|rubella|\bmr\b|\bmmr\b|\bmcv\d?\b/],
  ["VITAMIN_A", /vitamin\s*a|\bvit\s*a\b|\bvas\b/],
  ["MALARIA", /malaria|\bsmc\b|\bitn\b|\bllin|bed\s*-?nets?|\birs\b|\br21\b|rts,?s/],
  ["NTD", /\bntds?\b|deworm|albendazole|mebendazole|ivermectin|praziquantel|azithromycin|trachoma|schisto|lymphatic|\blf\b|oncho|filaria/],
];

/**
 * Disease group of a campaign type code (master-data CampaignTypes: its code or one of its aliases).
 * The code decides when it is known: word matching would read the SMC alias "MR-DN" as measles-rubella.
 */
const TYPE_DISEASE = new Map(
  masterData.CampaignTypes.flatMap((t) => [t.code, ...t.aliases].map((code) => [code, diseaseKeyOfCode(t.disease)])),
);
export const diseaseForType = (code) => TYPE_DISEASE.get(String(code || "").trim().toUpperCase()) || null;

/** Disease group of a DiseaseGroups code the service sends (campaign.disease), or null when it is not one. */
export const diseaseForCode = (code) => diseaseKeyOfCode(String(code || "").trim().toUpperCase());

/** Disease group from whatever describes the campaign (type name, tags, name). */
export const diseaseFor = (...texts) => {
  const text = texts.flat().filter(Boolean).join(" ").toLowerCase().replace(/_/g, " ");
  const hit = DISEASE_WORDS.find(([, re]) => re.test(text));
  return hit ? diseaseKeyOfCode(hit[0]) : OTHER_DISEASE.key;
};

/** Where a campaign is run (master-data Platforms). "paper" is entered by hand (non-digital). */
export const SOURCES = Object.freeze(
  masterData.Platforms.filter((p) => p.active)
    .sort(byOrder)
    .map((p) => Object.freeze({ key: p.code.toLowerCase(), code: p.code, label: p.labelKey, short: p.shortLabelKey, systems: p.sourceSystems })),
);
const OTHER_SOURCE = SOURCES.find((s) => s.code === "OTHER");
export const sourceOf = (key) => SOURCES.find((s) => s.key === key) || OTHER_SOURCE;

/** Source from the calendar service's sourceSystem: none is HCM, an unknown one is "other". */
export const sourceFor = (sourceSystem) => {
  const s = String(sourceSystem || "").trim().toUpperCase() || "HCM";
  return (SOURCES.find((p) => p.systems.includes(s)) || OTHER_SOURCE).key;
};

/** Campaign statuses the public calendar leaves out (master-data CampaignStatuses: cancelled, drafts). */
export const isShownStatus = (status) => {
  const code = String(status || "").trim().toUpperCase();
  return !masterData.CampaignStatuses.some((s) => s.code === code && !s.showOnPublicCalendar);
};

/** HCM calls its rounds cycles. */
export const roundWord = (c) => (c.source === "hcm" ? "SHCC_CYCLE_N" : "SHCC_ROUND_N");

/** What a card calls a campaign: its kind ("Polio vaccination"), as the prototype does; else its own name. */
export const titleOf = (c) => c.intervention || c.name;

/**
 * Tag on a card in the day and week views, for one day of one round:
 * completed (the round is over), ongoing (it has started: the same on each of its days, whichever day is viewed),
 * planned (dates may still change), or confirmed.
 */
export const toneOf = (c, round, today) =>
  round.e < today ? "done" : round.s <= today ? "live" : c.stage === "planned" ? "planned" : "confirmed";

export const TONE_LABEL = Object.freeze({
  done: "SHCC_STATUS_COMPLETED",
  planned: "SHCC_STATUS_PLANNED",
  live: "SHCC_STATUS_ONGOING",
  confirmed: "SHCC_STATUS_CONFIRMED",
});

/** Where the day being viewed falls in a round: "One day", "Starts on this day", "Ends on this day" or "Day 3 of 7". */
export const dayInRound = (t, day, s, e) =>
  s === e
    ? t("SHCC_ONE_DAY")
    : day === s
      ? t("SHCC_STARTS_THIS_DAY")
      : day === e
        ? t("SHCC_ENDS_THIS_DAY")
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

/**
 * Who a campaign is shown as run by. The calendar service sends no organisationName for campaigns from
 * HCM Console, so those are shown as DIGIT HCM's (with the DIGIT logo); any other campaign without one is
 * "Organisation not given". DIGIT_HCM_ORG is only a filter key, never shown.
 */
export const DIGIT_HCM_ORG = "@digit-hcm";
export const orgKey = (c) => c.organisation || (c.source === "hcm" ? DIGIT_HCM_ORG : "");

/** Keeps campaigns that match every filter. Empty filters match everything. */
export const filterCampaigns = (list, { query = "", organisations = [], sources = [], countries = [], disease = "all" } = {}, describe = () => "") => {
  const needle = query.trim().toLowerCase();
  return list.filter((c) => {
    if (organisations.length && !organisations.includes(orgKey(c))) return false;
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

/** A campaign's places as a CSV file that opens in Excel (a byte-order mark, quoted cells, CRLF lines).
 *  A cell that starts like a formula gets an apostrophe in front, so Excel shows it and does not run it. */
export const boundariesCsv = (head, rows) => {
  const cell = (v) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}`;
};

