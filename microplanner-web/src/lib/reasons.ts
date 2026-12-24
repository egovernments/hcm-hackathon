// Behind every question: where the finding comes from, why it matters, and what a "no" means. No UI here.
// An estimate is called an estimate, so that nobody takes it for a count.

import type { Issue } from "../api/types";
import { codeLabel, formatNumber, plural } from "../labels";
import { readEvidence, readFix } from "./issues";

export interface Reason {
  /** The data and the rule: "HCM's households of 2025, compared with your file". */
  source: string;
  /** Seen from space or worked out with averages: somebody should look before it is used. */
  estimate: boolean;
  matters: string;
  /** What happens with "no". */
  loss: string;
}

const NOTHING = "Nothing changes.";
const PEOPLE_DECIDE = "The number of people decides how many nets, bales and teams a village gets.";
const DISTANCE_MATTERS = "People who live too far from a site often do not come, and then they get no net.";
const NO_NETS = "A village that is not in the plan gets no nets and no team.";
const POSITION_MATTERS = "Without the right place the plan cannot tell who lives too far from a site.";
const VEHICLE_MATTERS = "The vehicle decides how many trips it takes to bring the bales to a site.";

const number = (value: unknown) => (typeof value === "number" ? value : undefined);
const people = (n: number) => `${formatNumber(n)} people`;

/** `buildings`: which data that is, "Google Open Buildings (2025)". */
export function reasonOf(issue: Issue, buildings: string | null = null): Reason {
  const e = issue.evidence;
  const { outside, transport, rowInFile } = readEvidence(issue);
  const campaign = `The households HCM registered in the last campaign${outside?.year ? ` (${outside.year})` : ""}`;
  const roofs = `Houses seen on satellite pictures${buildings ? ` (${buildings})` : ""}`;
  const reach = number(e.reach_km);
  const within = reach === undefined ? "in reach" : `within ${formatNumber(reach)} km`;
  const [now, then] = [number(e.people_in_reach), number(e.people_in_reach_then)];

  switch (issue.rule) {
    case "source_gap_golden": {
      const limit = number(e.threshold_percent);
      const more = outside && outside.ours !== null ? outside.value - outside.ours : 0;
      return {
        source: `${campaign}, next to the number in your file.${limit ? ` We ask when they are more than ${limit}% apart.` : ""}`,
        estimate: false,
        matters: PEOPLE_DECIDE,
        loss:
          more > 0
            ? `The plan keeps your number. If the last campaign is right, ${people(more)} get no net.`
            : "The plan keeps your number.",
      };
    }
    case "missing_from_file":
      return {
        source: rowInFile
          ? `${campaign}, next to row ${rowInFile} of your file.`
          : `${campaign}. The name or code of this village is not in your file.`,
        estimate: false,
        matters: NO_NETS,
        loss: outside ? `If the village exists, ${people(outside.value)} get no net.` : NO_NETS,
      };
    case "area_missing_from_file":
      return { source: `${campaign}.`, estimate: false, matters: NO_NETS, loss: NOTHING };
    case "area_gap_worldpop":
      return {
        source:
          `WorldPop${outside?.year ? ` (${outside.year})` : ""}, a map of people made from satellite pictures and the ` +
          "census. It is good for a whole health area, but not exact.",
        estimate: true,
        matters: "A big difference can mean that a village is missing, or that one is counted twice.",
        loss: NOTHING,
      };
    case "transport_suggestion": {
      // From L9 the server also weighs the cost and keeps only vehicles that can use the site's road.
      const current = e.current as Record<string, unknown> | undefined;
      const withCost = typeof current?.transport_cost === "number";
      return {
        source: withCost
          ? "Worked out from the bales of this site, how many bales each vehicle carries, what a km costs, the " +
            "distance from the depot and the road to the site (figures and facts of your plan). Only vehicles that " +
            "can use that road are suggested. We do not know which vehicles are there."
          : "Worked out from the bales of this site and how many bales each vehicle carries (a rate of your plan). " +
            "We do not know the road, or which vehicles are there.",
        estimate: true,
        matters: "Fewer trips save fuel and days. But the vehicle must be there, and the road must be good enough.",
        loss: transport
          ? `The site keeps its ${plural(transport.from.trips, "trip")} by ${codeLabel(transport.from.vehicle).toLowerCase()}.`
          : NOTHING,
      };
    }
    case "missed_settlement": {
      const each = number(e.people_per_building);
      return {
        source:
          `${roofs}: a group of houses that is in no village of your plan.` +
          (each ? ` People are estimated with ${formatNumber(each)} per house.` : ""),
        estimate: true,
        matters: "If people live here, no nets are planned for them. It may also be a market, a school or a farm.",
        loss: "Nothing is added. Reject only if no one lives there.",
      };
    }
    case "village_not_in_plan":
      return {
        source: `The village borders of HCM, and ${roofs.charAt(0).toLowerCase()}${roofs.slice(1)}.`,
        estimate: true,
        matters: NO_NETS,
        loss: NOTHING,
      };
    case "add_booth": {
      const gained = number(e.people_gained);
      return {
        source: `${roofs}, and the straight distance to each site. We do not know roads, rivers or safe places.`,
        estimate: true,
        matters: DISTANCE_MATTERS,
        loss:
          gained === undefined || reach === undefined
            ? NOTHING
            : `${people(gained)} stay more than ${formatNumber(reach)} km from their site.`,
      };
    }
    case "closer_site":
    case "move_site":
    case "low_site_coverage":
      return {
        source: `${roofs}, and the straight distance to each site. We do not know roads or rivers.`,
        estimate: true,
        matters: DISTANCE_MATTERS,
        loss:
          now === undefined || then === undefined
            ? NOTHING
            : `Only ${people(now)} live ${within} of the site, and not ${formatNumber(then)}.`,
      };
    case "last_site_place":
      return {
        source: "HCM's list of the places that earlier campaigns used.",
        estimate: false,
        matters: POSITION_MATTERS,
        loss: "The place of this site stays unknown.",
      };
    case "site_without_position":
      return {
        source: "Your files say no place for these sites.",
        estimate: false,
        matters: POSITION_MATTERS,
        loss: "",
      };
    case "too_few_villages_on_map":
      return {
        source: "Your files and HCM have no place for many villages.",
        estimate: false,
        matters: "With more villages on the map we can find houses the plan does not cover.",
        loss: "",
      };
    case "coordinates_swapped":
    case "coordinates_far_away":
      return {
        source: "The latitude and longitude in your file, next to the place HCM knows for each village.",
        estimate: false,
        matters: POSITION_MATTERS,
        loss: "These villages stay without the place of the file.",
      };
    case "depot_distance_zero":
      return {
        source:
          "Your file says these sites are 0 km from the depot. Files often keep the real distance on a total row " +
          "of the site, and 0 on the rows of its villages.",
        estimate: false,
        matters: "At 0 km bringing the bales costs nothing, so the plan's transport cost is too low.",
        loss: "",
      };
    case "default_value_used":
      if (issue.field === "access")
        return {
          source: "Your file does not say what road leads to these sites, so the plan assumes the usual one.",
          estimate: false,
          matters: "The road decides which vehicles can reach a site, and what a trip costs.",
          loss: "",
        };
      if (issue.field === "depot_distance_km")
        return {
          source: "Your file does not say how far the depot is, so the plan assumes the usual distance.",
          estimate: false,
          matters: "The distance from the depot decides what bringing the bales costs.",
          loss: "",
        };
      return {
        source: "Your file has no vehicle we know for these sites, so the plan uses the usual one of this campaign.",
        estimate: false,
        matters: VEHICLE_MATTERS,
        loss: "",
      };
    case "distance_to_old_site":
      return {
        source: "Your file has the distance to the old site. You moved these villages to another one.",
        estimate: false,
        matters: DISTANCE_MATTERS,
        loss: "",
      };
    case "file_rate_differs":
      return {
        source: "The people and households of all villages in your own file, divided by each other.",
        estimate: false,
        matters: "This rate is used for every village, so it changes the whole plan.",
        loss: "The plan keeps its own rate.",
      };
    case "village_without_population":
      return {
        source: "Your own file: the cell for the people is empty.",
        estimate: false,
        matters: NO_NETS,
        loss: "",
      };
  }
  return {
    source: "Our check of your own files.",
    estimate: false,
    matters: readFix(issue) || issue.severity !== "info" ? "It can change numbers of the plan." : "Good to know.",
    loss: NOTHING,
  };
}

export interface MapWords {
  title: string;
  /** What the red ring marks. */
  ring: string;
  help: string;
}

const MAPS: Record<string, MapWords> = {
  missed_settlement: {
    title: "The houses that are in no village",
    ring: "The middle of these houses",
    help: "Choose “Satellite” in the corner of the map to see the roofs.",
  },
  add_booth: {
    title: "Where the camp would stand",
    ring: "The place for the camp",
    help: "Look at the villages around it: is there a road, or a river between them?",
  },
  move_site: {
    title: "Where the camp would move to",
    ring: "The new place of the camp",
    help: "The dotted lines go from each village to the site that serves it today.",
  },
  closer_site: {
    title: "The village and the sites near it",
    ring: "The village",
    help: "The dotted line goes to the site that serves the village today.",
  },
  last_site_place: {
    title: "Where the site stood last time",
    ring: "The place of the last campaign",
    help: "Say yes if the site stands there again.",
  },
};

export function mapWords(rule: string): MapWords {
  return MAPS[rule] ?? { title: "The place", ring: "The place of this question", help: "" };
}
