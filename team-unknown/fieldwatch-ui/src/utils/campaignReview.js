// Campaign review: the campaign manager's look back over the whole campaign,
// to plan the next round. Built from /fieldwatch/metrics/v1/_search (no
// fromDay/toDay, so every campaign day), plus dismissal reasons and rule
// drafts where the engine has them. Counts per area and per rule only: never per worker.

import { REASONS } from "./constants.js";
import { areaShort } from "./format.js";

/** Only campaign managers (level 3) get the page. FIELDWATCH_ROLES can rename the role code, so go by level. */
export const canReviewCampaign = (me) => (me?.level ?? 0) >= 3;

/** A rule needs this many confirmed or dismissed flags before the page suggests a next step. */
export const MIN_DECIDED = 3;
/** False-alarm rates from which the page suggests checking the threshold, or turning the rule off. */
export const CHECK_FROM = 0.4;
export const OFF_FROM = 0.8;

const decided = (x) => (x.confirmed ?? 0) + (x.dismissed ?? 0);
const rate = (x) => (decided(x) ? +((x.dismissed ?? 0) / decided(x)).toFixed(3) : null);

/**
 * What to do with a rule next round, from its flags this campaign.
 * A suggestion only: a rule change is made on the Rules page.
 */
export function nextStep(rule) {
  const n = decided(rule);
  if (!rule.flags) return { key: "none", label: "No flags", hint: "It raised nothing this campaign." };
  if (n < MIN_DECIDED) {
    return { key: "few", label: "Too few to judge", hint: `Only ${n} of its flags ${n === 1 ? "was" : "were"} confirmed or dismissed; ${MIN_DECIDED} are needed.` };
  }
  const r = rate(rule);
  if (r >= OFF_FROM) return { key: "off", label: "Consider turning it off", hint: "Most of its flags were false alarms." };
  if (r >= CHECK_FROM) return { key: "check", label: "Check the threshold", hint: "Many of its flags were false alarms." };
  return { key: "keep", label: "Keep", hint: "Most of its flags pointed at real problems." };
}

/** The most common dismissal reasons, as "GPS error (2), Shared device (1) + 2 more". */
export function topReasons(reasons, count = 3) {
  const all = Object.entries(reasons || {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = all.slice(0, count).map(([code, n]) => `${REASONS[code] || code} (${n})`).join(", ");
  return all.length > count ? `${shown} + ${all.length - count} more` : shown;
}

/**
 * The area one level below the viewer's own area that `path` sits in: for a
 * campaign manager over a state, its district. The longest own area wins.
 */
export function groupOf(path, mine = []) {
  const top = mine.filter((m) => path.startsWith(m)).sort((a, b) => b.length - a.length)[0];
  if (!top) return path;
  const below = path.slice(top.length).split("/").filter(Boolean);
  return below.length ? `${top}${below[0]}/` : top;
}

/** Adds the per-area rows of the metrics up to one row per group (see groupOf). */
export function byGroup(rows = [], mine = []) {
  const groups = new Map();
  for (const r of rows) {
    const key = groupOf(r.areaPath, mine);
    const g = groups.get(key) || { areaPath: key, areas: 0, paths: [], raised: 0, confirmed: 0, closed: 0, dismissed: 0, open: 0, escalated: 0, coverageGaps: 0 };
    g.areas += 1;
    g.paths.push(r.areaPath);
    // Every flag is open, closed or dismissed.
    g.raised += (r.open ?? 0) + (r.closed ?? 0) + (r.dismissed ?? 0);
    g.confirmed += r.confirmed ?? 0;
    g.closed += r.closed ?? 0;
    g.dismissed += r.dismissed ?? 0;
    g.open += r.open ?? 0;
    g.escalated += r.escalated ?? 0;
    g.coverageGaps += r.coverageGaps ?? 0;
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, dismissalRate: rate(g) }));
}

/** Areas with something to follow up next round, most confirmed problems first. */
export function followUps(rows = []) {
  const n = (v) => v ?? 0;
  return rows
    .filter((r) => n(r.confirmed) || n(r.open) || n(r.coverageGaps) || n(r.escalated))
    .sort((a, b) =>
      n(b.confirmed) - n(a.confirmed) || n(b.open) - n(a.open) || n(b.coverageGaps) - n(a.coverageGaps) ||
      n(b.escalated) - n(a.escalated) || a.areaPath.localeCompare(b.areaPath));
}

/**
 * A name for each area path: from the area list (with its parents' names),
 * the metrics rows and the user's own areas; else the path's last part.
 */
export function areaNamer({ mine = [], rows = [], features = [] } = {}) {
  const names = {};
  for (const f of features) {
    const p = f.properties || {};
    if (p.parentPath && p.parentName) names[p.parentPath] = p.parentName;
    if (p.name) names[p.areaPath] = p.name;
  }
  for (const r of rows) if (r.name) names[r.areaPath] = r.name;
  for (const a of mine) if (a.name && a.name !== a.areaPath) names[a.areaPath] = a.name;
  return (path) => names[path] || areaShort(path);
}

/** What to call a row of byGroup. A group without a name of its own goes by the areas in it: "Lake clinic, Hill post + 2 more". */
export function groupName(group, nameOf) {
  const code = areaShort(group.areaPath);
  if (nameOf(group.areaPath) !== code) return nameOf(group.areaPath);
  const named = group.paths.filter((p) => nameOf(p) !== areaShort(p)).map(nameOf);
  if (!named.length) return code;
  const more = group.paths.length - Math.min(named.length, 2);
  return `${named.slice(0, 2).join(", ")}${more ? ` + ${more} more` : ""}`;
}

// ---------------------------------------------------------------- CSV

// A cell that starts like a formula runs as one in a spreadsheet, so it gets a leading quote.
const FORMULA = /^[=+\-@\t\r]/;

export function csvCell(value) {
  if (value == null) return "";
  let s = String(value);
  if (typeof value === "string" && FORMULA.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** columns: [{ label, value: (row) => cell }]. CRLF line ends, as RFC 4180 has them. */
export function toCsv(columns, rows) {
  const lines = [columns.map((c) => csvCell(c.label)), ...rows.map((r) => columns.map((c) => csvCell(c.value(r))))];
  return `${lines.map((cells) => cells.join(",")).join("\r\n")}\r\n`;
}

/** Saves the text as a CSV file. The byte-order mark makes Excel read it as UTF-8. */
export function downloadCsv(filename, text) {
  const url = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
