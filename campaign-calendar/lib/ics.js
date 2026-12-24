import { addDays } from "./dates.js";

const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
const compact = (day) => day.replaceAll("-", "");
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");

/** RFC 5545: at most 75 bytes a line, never splitting a character. */
export const fold = (line) => {
  let out = "", size = 0;
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch);
    if (size + bytes > 75) { out += "\r\n "; size = 1; }
    out += ch;
    size += bytes;
  }
  return out;
};

const event = ({ uid, start, end, title, description, status, updated }) => [
  "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp(updated)}`, `LAST-MODIFIED:${stamp(updated)}`,
  `DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(addDays(end, 1))}`, // DTEND is exclusive
  `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(description)}`, `STATUS:${status}`, "TRANSP:TRANSPARENT", "END:VEVENT",
];

export const buildIcs = ({ title, campaigns, overlaps, rounds = [], districtName }) => {
  const names = (codes) => codes.map(districtName).join(", ");
  const jointWith = (c) => rounds.filter((r) => r.accepted.some((m) => m.campaignId === c.id)).map((r) => `\n${r.merge ? "Merged" : "Joint round"} in ${names(r.districts)} with ${r.accepted.filter((m) => m.campaignId !== c.id).map((m) => `${m.campaign.name} (${m.campaign.org})`).join(", ")}`).join("");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Shared Campaign Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(title)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ...campaigns.flatMap((c) => event({
      uid: `${c.id}@campaign-calendar`, start: c.start, end: c.end, title: `${c.name} (${c.org})`, updated: c.updated,
      status: { confirmed: "CONFIRMED", completed: "CONFIRMED", cancelled: "CANCELLED" }[c.status] || "TENTATIVE",
      description: `${c.category}\nOrganisation: ${c.org}\nStatus: ${c.status}\nDistricts: ${names(c.districts) || "not set yet"}\nSource: ${c.source}${jointWith(c)}`,
    })),
    ...overlaps.flatMap((o) => event({
      uid: `overlap-${o.key.replace("|", "-")}@campaign-calendar`, start: o.start, end: o.start, updated: Math.max(o.a.updated, o.b.updated), status: "CONFIRMED",
      title: `${o.type === "clash" ? "Clash" : "Chance to combine"}: ${o.a.name} and ${o.b.name}`, description: `${o.reason}\nDistricts: ${names(o.districts)}`,
    })),
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
};
