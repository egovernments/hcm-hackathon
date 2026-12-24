// The things to decide, as questions in simple words: what is asked, why, and what each button does. No UI here.
// The server's own message is the fallback, so a rule this app does not know yet still reads well.

import type { Issue, Location } from "../api/types";
import { codeLabel, formatNumber, plural, rateLabel, type Tone } from "../labels";
import { needsPeople, readEvidence, readFix, ruleLabel } from "./issues";
import type { Position } from "./parse";

export interface Question {
  ask: string;
  /** What we found, in numbers. Where it comes from and why it matters is in lib/reasons.ts. */
  found: string;
  /** The words on the buttons. */
  yes: string;
  no: string;
  /** Nothing to run: one button is enough ("OK, I checked this"). */
  onlyNote: boolean;
}

export type Importance = "must" | "important" | "optional";

export const IMPORTANCE_WORDS: Record<Importance, string> = {
  must: "Must decide",
  important: "Changes the plan",
  optional: "Good to check",
};

export const IMPORTANCE_TONE: Record<Importance, Tone> = { must: "red", important: "amber", optional: "blue" };

/** These answers change numbers. A new place on the map alone changes none. */
const CHANGES_NUMBERS = new Set(["set_override", "set_assumption", "add_settlement", "add_site", "move_settlement"]);
/** Without a ready fix, but what the user enters changes numbers. */
const ENTERED = new Set([
  "default_value_used",
  "depot_distance_zero",
  "village_without_population",
  "village_not_in_plan",
]);

export function importance(issue: Issue): Importance {
  if (issue.severity === "blocking") return "must";
  const fix = readFix(issue);
  return ENTERED.has(issue.rule) || (fix && CHANGES_NUMBERS.has(fix.command)) ? "important" : "optional";
}

const RANK: Record<Importance, number> = { must: 0, important: 1, optional: 2 };

/** Must decide first, then the ones that change numbers; the same kind stays together. */
export function inOrder(issues: Issue[]): Issue[] {
  const first = new Map<string, number>();
  issues.forEach((i, n) => first.set(i.rule, Math.min(first.get(i.rule) ?? n, n)));
  return [...issues].sort(
    (a, b) => RANK[importance(a)] - RANK[importance(b)] || (first.get(a.rule) ?? 0) - (first.get(b.rule) ?? 0),
  );
}

/**
 * The server's message without its advice about buttons ("Accept to …", "Reject if …"): ours have other names.
 * "3 village(s)" becomes "3 villages".
 */
export function withoutAdvice(message: string): string {
  return message
    .replace(
      /\b(\d[\d,]*) (\w+)\(s\)/g,
      (_, count: string, word: string) => `${count} ${word}${count === "1" ? "" : "s"}`,
    )
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/^(accept|reject|if it is a village the plan missed)\b/i.test(sentence))
    .join(" ");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

const people = (n: number) => `${formatNumber(n)} people`;
/** "a tricycle", "an animal cart" */
const a = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

/** The question of rules whose message already says the rest. */
const ASK: Record<string, string> = {
  area_missing_from_file: "Is a whole health area missing?",
  area_type_assumed: "What kind of place are these villages: town, or houses far apart?",
  boundary_overlap: "Two village borders overlap. Is that a problem?",
  calculation_failed: "Which value is missing here?",
  coordinates_far_away: "Are these villages on the wrong place of the map?",
  default_value_used: "Which vehicle do these sites use?",
  depot_distance_zero: "How far is the depot from these sites?",
  distance_to_old_site: "How far are these villages from their new site?",
  duplicate_settlement: "Is a village in the file two times?",
  formula_without_value: "Some cells have a formula but no number. Is that fine?",
  low_site_coverage: "Many people live far from their site. Is that fine?",
  same_boundary: "Do two places of the file have the same HCM place?",
  site_values_differ: "The file has different values for one site. Is ours right?",
  site_without_position: "Where are these sites?",
  subtotal_differs: "A total in the file is different. Is our total right?",
  too_few_villages_on_map: "Do you know where more villages are?",
  unreadable_number: "Some numbers could not be read. Is that fine?",
  user_numbers_lost: "One of your changes was lost. Do you want it back?",
  village_not_in_plan: "HCM has villages that the plan does not have. Do people live there?",
  village_without_population: "How many people live in these villages?",
};

/** Not answered with a click: the user enters something, inside the question. The words are for "go on without it". */
/** A value the file did not give, so the template's default counts: what it is about, by field. */
const ASSUMED_WHAT: Record<string, { ask: string; says: string }> = {
  transport_mode: { ask: "Which vehicle do these sites use?", says: "which vehicle" },
  access: { ask: "What road leads to these sites?", says: "what road access" },
  depot_distance_km: { ask: "How far is the depot from these sites?", says: "how far from the depot" },
};

const BY_HAND: Record<string, string> = {
  coordinates_far_away: "Go on without their places",
  default_value_used: "Keep the usual vehicle for all",
  depot_distance_zero: "Keep 0 km: the stock is already there",
  distance_to_old_site: "Keep the old distances",
  site_without_position: "Go on without their places",
  too_few_villages_on_map: "Go on without their places",
  village_not_in_plan: "Leave them out of the plan",
  village_without_population: "Leave them out of the plan",
};

export function changedByHand(issue: Issue): boolean {
  return issue.rule in BY_HAND;
}

export function questionOf(issue: Issue, places: Location[]): Question {
  const evidence = readEvidence(issue);
  const fix = readFix(issue);
  const e = issue.evidence;
  const name = (id: string | null | undefined) => places.find((p) => p.id === id)?.name;
  const here = name(issue.location_id) ?? "this place";
  const reach = number(e.reach_km);
  const now = number(e.people_in_reach);
  const then = number(e.people_in_reach_then);
  const within = reach === undefined ? "near their site" : `within ${formatNumber(reach)} km of their site`;

  switch (issue.rule) {
    case "value_no_code": {
      const word = text(e.raw_value);
      if (!word) break;
      return {
        ask: `The plan does not know the word “${word}”. Is that fine?`,
        found: withoutAdvice(issue.message),
        yes: "Yes, go on without it",
        no: "",
        onlyNote: true,
      };
    }
    case "transport_suggestion": {
      if (!evidence.transport) break;
      const { from, to } = evidence.transport;
      const [old, better] = [codeLabel(from.vehicle).toLowerCase(), codeLabel(to.vehicle).toLowerCase()];
      const bales = number(e.bales);
      return {
        ask: `Use ${a(better)} for ${here}?`,
        found:
          `${here} gets ${bales === undefined ? "its bales" : plural(bales, "bale")}. ${codeLabel(from.vehicle)}: ` +
          `${plural(from.trips, "trip")}. ${codeLabel(to.vehicle)}: ${plural(to.trips, "trip")}.`,
        yes: `Yes, use ${a(better)}`,
        no: `No, keep the ${old}`,
        onlyNote: false,
      };
    }
    case "source_gap_golden": {
      if (!evidence.outside || evidence.outside.ours === null) break;
      const { ours, value, year } = evidence.outside;
      const campaign = `The last campaign${year ? ` (${year})` : ""} registered ${people(value)}`;
      const why = `Your data says ${people(ours)}. ${campaign}.`;
      if (fix)
        return {
          ask: `How many people live in ${here}?`,
          found: why,
          yes: `Use ${formatNumber(value)}`,
          no: `Keep ${formatNumber(ours)}`,
          onlyNote: false,
        };
      return {
        ask: `Is ${people(ours)} right for ${here}?`,
        found: `${why} Possible causes: the last campaign missed some households, or the file counts too many.`,
        yes: "Yes, my number is right",
        no: "",
        onlyNote: true,
      };
    }
    case "missing_from_file": {
      if (!evidence.outside || !fix?.name) break;
      const { value, year } = evidence.outside;
      const unknown = Array.isArray(e.not_in_hcm) ? e.not_in_hcm.filter((n) => typeof n === "string") : [];
      const other = unknown.length
        ? ` First check that it is not one of these villages under another name: ${unknown.slice(0, 5).join(", ")}.`
        : "";
      const why = evidence.rowInFile
        ? `Your data has this village in row ${evidence.rowInFile}, but without a number of people.`
        : "Your data does not have this village.";
      return {
        ask: `Add the village ${fix.name}?`,
        found: `${why} The last campaign${year ? ` (${year})` : ""} registered ${people(value)} there.${other}`,
        yes: `Yes, add it with ${people(value)}`,
        no: "No, leave it out",
        onlyNote: false,
      };
    }
    case "area_gap_worldpop": {
      if (!evidence.outside || evidence.outside.ours === null) break;
      const { ours, value } = evidence.outside;
      return {
        ask: `Is ${people(ours)} right for ${here}?`,
        found:
          `WorldPop, an estimate from satellite pictures, says about ${people(value)}. It is only a rough number. ` +
          (value > ours ? "Check that no village is missing." : "Check that no village is counted twice."),
        yes: "Yes, my number is right",
        no: "",
        onlyNote: true,
      };
    }
    case "add_booth": {
      const gained = number(e.people_gained);
      if (gained === undefined || reach === undefined) break;
      const villages = Array.isArray(e.villages)
        ? e.villages.map((v) => text((v as { name?: unknown } | null)?.name)).filter((n) => n !== undefined)
        : [];
      return {
        ask: `Open an extra camp in ${text(e.place) ?? here}?`.replace("in near ", "near "),
        found:
          `${people(gained)} live more than ${formatNumber(reach)} km from their site. With this camp they would be ` +
          `close enough.${villages.length ? ` It would serve ${villages.join(", ")}.` : ""}`,
        yes: "Yes, open the camp",
        no: "No extra camp here",
        onlyNote: false,
      };
    }
    case "closer_site": {
      const site = name(fix?.servedById);
      if (!site || now === undefined || then === undefined) break;
      return {
        ask: `Let ${site} serve ${here}?`,
        found: `${site} is closer. Today ${people(now)} of ${here} live ${within}. Then it would be ${formatNumber(then)}.`,
        yes: `Yes, use ${site}`,
        no: "No, keep it as it is",
        onlyNote: false,
      };
    }
    case "move_site": {
      const to = text(e.to);
      if (!to || now === undefined || then === undefined) break;
      return {
        ask: `Move the camp ${here} to ${to}?`.replace("to near ", "to a place near "),
        found: `Today ${people(now)} live ${within}. After the move it would be ${formatNumber(then)}.`,
        yes: "Yes, move it",
        no: "No, leave it there",
        onlyNote: false,
      };
    }
    case "last_site_place":
      return {
        ask: `Put ${here} at the same place as last time?`,
        found: withoutAdvice(issue.message),
        yes: "Yes, same place",
        no: "No, not there",
        onlyNote: false,
      };
    case "missed_settlement":
      return {
        ask: "Is a village missing here?",
        found: withoutAdvice(issue.message),
        yes: "Yes, add it",
        no: "No, the area is uninhabited",
        onlyNote: false,
      };
    case "site_without_position": {
      const sites = Array.isArray(e.location_ids) ? e.location_ids.map((id) => name(text(id))).filter(Boolean) : [];
      if (!sites.length) break;
      return {
        ask: sites.length === 1 ? `Where is ${sites[0]}?` : (ASK.site_without_position as string),
        found:
          `The plan does not know the place of ${sites.slice(0, 5).join(", ")}${sites.length > 5 ? ", â€¦" : ""}. ` +
          "Choose the village it stands in, a place of an earlier campaign, or click the map.",
        yes: BY_HAND.site_without_position as string,
        no: "",
        onlyNote: true,
      };
    }
    case "default_value_used": {
      const sites = Array.isArray(e.location_ids) ? e.location_ids.map((id) => name(text(id))).filter(Boolean) : [];
      const assumed = typeof e.assumed === "number" ? `${formatNumber(e.assumed)} km` : text(e.assumed);
      if (!sites.length || !assumed) break;
      const what = ASSUMED_WHAT[issue.field ?? ""] ?? ASSUMED_WHAT.transport_mode;
      const them = sites.length === 1 ? sites[0] : plural(sites.length, "site");
      const shown = typeof e.assumed === "number" ? assumed : codeLabel(assumed).toLowerCase();
      return {
        ask: what?.ask ?? (ASK.default_value_used as string),
        found:
          `Your data does not say ${what?.says ?? "which vehicle"} ${them} ${sites.length === 1 ? "has" : "have"}. ` +
          `The plan uses ${shown} until you say more.`,
        yes: `Keep ${shown} for ${sites.length === 1 ? "it" : "all"}`,
        no: "",
        onlyNote: true,
      };
    }
    case "file_rate_differs": {
      if (!fix?.key || typeof fix.value !== "number") break;
      return {
        ask: `Use ${formatNumber(fix.value)} ${rateLabel(fix.key).toLowerCase()}?`,
        found: withoutAdvice(issue.message),
        yes: `Yes, use ${formatNumber(fix.value)}`,
        no: "No, keep the plan's rate",
        onlyNote: false,
      };
    }
    case "area_type_differs":
      return {
        ask: "Is the file or the map right about what kind of place these villages are?",
        found: withoutAdvice(issue.message),
        yes: "Use what the buildings show",
        no: "Keep what the file says",
        onlyNote: false,
      };
    case "coordinates_swapped":
      return {
        ask: "Turn these positions around?",
        found: withoutAdvice(issue.message),
        yes: "Yes, turn them around",
        no: "No, leave them",
        onlyNote: false,
      };
  }
  return {
    ask: ASK[issue.rule] ?? ruleLabel(issue.rule),
    found: withoutAdvice(issue.message),
    yes: fix ? "Accept" : (BY_HAND[issue.rule] ?? "OK, I checked this"),
    no: fix ? "Reject" : "",
    onlyNote: fix === null,
  };
}

/** What the user answered, in the words of the button. */
export function answerWords(issue: Issue, places: Location[]): string {
  const q = questionOf(issue, places);
  if (issue.status === "edited") return "Your own value";
  return issue.status === "rejected" ? q.no : q.yes;
}

/** What a map should show with the question: the spot it is about, and the places around it. */
export interface Spot {
  at: Position | null;
  ids: string[];
}

const ABOUT_A_PLACE = new Set(["add_booth", "closer_site", "move_site", "last_site_place", "missed_settlement"]);

export function spotOf(issue: Issue, places: Location[]): Spot | null {
  if (!ABOUT_A_PLACE.has(issue.rule)) return null;
  const e = issue.evidence;
  const fix = issue.suggested_fix ?? {};
  const byId = new Map(places.map((p) => [p.id, p]));
  const inside = byId.get(text(fix.located_in_id) ?? "");
  const at =
    [e, fix, inside]
      .map((o) => {
        const latitude = number((o as Position | undefined)?.latitude);
        const longitude = number((o as Position | undefined)?.longitude);
        return latitude !== undefined && longitude !== undefined ? { latitude, longitude } : null;
      })
      .find(Boolean) ?? null;
  const serves = Array.isArray(fix.serves) ? fix.serves.filter((id) => typeof id === "string") : [];
  // The houses in no village: close to them, or they are too small to see.
  const around = issue.rule === "missed_settlement" && at ? [] : [issue.location_id, fix.served_by_id, ...serves];
  const ids = [...around, e.nearest_village_id]
    .map((id) => byId.get(text(id) ?? ""))
    .flatMap((p) => (p ? [p, around.length && p.served_by_id ? byId.get(p.served_by_id) : undefined] : []))
    .filter((p) => p !== undefined && (p.level === "site" || p.level === "settlement") && p.latitude !== null)
    .map((p) => (p as Location).id);
  return at || ids.length ? { at, ids: [...new Set(ids)] } : null;
}

/** The place whose surroundings show the houses the question is about, and how far around it to look. */
export function housesNear(issue: Issue, places: Location[]): { locationId: string; km: number } | null {
  if (!ABOUT_A_PLACE.has(issue.rule) || issue.rule === "last_site_place") return null;
  const e = issue.evidence;
  const fix = issue.suggested_fix ?? {};
  const serves = Array.isArray(fix.serves) ? fix.serves : [];
  const place = [e.nearest_village_id, fix.located_in_id, ...serves, issue.location_id]
    .map((id) => places.find((p) => p.id === id))
    .find((p) => p !== undefined && p.latitude !== null);
  if (!place) return null;
  const km = (number(e.distance_km) ?? number(e.reach_km) ?? 2) + 1;
  return { locationId: place.id, km: Math.min(Math.ceil(km), 50) };
}

/** The answer needs more than a click: how many people live in a village nobody has counted. */
export function asksForPeople(issue: Issue): boolean {
  return needsPeople(readFix(issue));
}
