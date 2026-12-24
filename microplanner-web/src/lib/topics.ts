// The questions of a plan, gathered into topics: one kind of question is one topic, however many places it is about.
// No UI here.

import type { Issue } from "../api/types";
import { closesByItself, readFix, ruleLabel } from "./issues";
import { asksForPeople, changedByHand, importance, inOrder } from "./questions";
import { isForNow } from "./suggestions";

export type TopicGroup = "plan" | "good" | "field";

export const GROUPS: { group: TopicGroup; title: string }[] = [
  { group: "plan", title: "At your desk: changes the plan" },
  { group: "good", title: "At your desk: good to check" },
  { group: "field", title: "For the field team" },
];

export interface Topic {
  /** The group and the rule: one rule can be at the desk and with the field team. */
  id: string;
  rule: string;
  group: TopicGroup;
  title: string;
  /** Still to answer, what must be decided first. */
  open: Issue[];
  /** Answered by a person. What the engine closed is not here. */
  answered: Issue[];
  /** At least one of them stops the plan. */
  must: boolean;
}

/** One place, and many: "12 health areas may be missing". */
const TITLES: Record<string, [one: string, many: string]> = {
  add_booth: ["An extra camp could help", "# extra camps could help"],
  area_gap_worldpop: ["People differ from WorldPop", "# health areas differ from WorldPop"],
  area_missing_from_file: ["A health area may be missing", "# health areas may be missing"],
  area_type_assumed: ["Kind of area is assumed", "# kinds of area are assumed"],
  area_type_differs: ["File and buildings differ on the kind of area", "# kinds of area differ from the buildings"],
  boundary_overlap: ["Two village borders overlap", "# village borders overlap"],
  closer_site: ["A village is closer to another site", "# villages are closer to another site"],
  coordinates_swapped: ["Positions are turned around", "# positions are turned around"],
  default_value_used: ["A value is assumed", "# values are assumed"],
  duplicate_settlement: ["A village is listed twice", "# villages are listed twice"],
  file_rate_differs: ["Your file uses another rate", "Your file uses # other rates"],
  last_site_place: ["One site: same place as last time?", "# sites: same place as last time?"],
  low_site_coverage: ["A site many people cannot reach", "# sites many people cannot reach"],
  missed_settlement: ["Houses that are in no village", "# groups of houses are in no village"],
  missing_from_file: ["A village is missing", "# villages are missing"],
  move_site: ["A camp could move closer", "# camps could move closer"],
  site_without_position: ["Sites without a position", "# questions about sites without a position"],
  source_gap_golden: ["A village differs from the last campaign", "# villages differ from the last campaign"],
  subtotal_differs: ["Totals in the file do not add up", "# totals in the file do not add up"],
  transport_suggestion: ["One site could use a better vehicle", "# sites could use a better vehicle"],
  unreadable_number: ["Numbers that could not be read", "# numbers could not be read"],
  value_no_code: ["A word we do not know", "# words we do not know"],
  village_not_in_plan: ["HCM villages that are not in the plan", "HCM villages in # areas are not in the plan"],
  village_without_population: ["Villages without people", "# villages without people"],
};

export function topicTitle(rule: string, count: number): string {
  const [one, many] = TITLES[rule] ?? [ruleLabel(rule), `${ruleLabel(rule)} (#)`];
  return count === 1 ? one : many.replace("#", count.toLocaleString("en-US"));
}

/** Nothing to answer yet: open, or answered only for now while the team checks it. */
const isWaiting = (issue: Issue) => issue.status === "open" || isForNow(issue);

function groupOf(issue: Issue, important: ReadonlySet<string>): TopicGroup {
  if (issue.step === "suggestion" || issue.asked_team_at !== null) return "field";
  return important.has(issue.rule) ? "plan" : "good";
}

export function topicsOf(issues: Issue[]): Topic[] {
  const asked = inOrder(issues.filter((i) => i.status === "open" || i.decided_by !== "engine"));
  // The whole kind is important when one of its questions is, answered or not: a topic does not jump around.
  const important = new Set(asked.filter((i) => importance(i) !== "optional").map((i) => i.rule));
  const byId = new Map<string, Issue[]>();
  for (const issue of asked) {
    const id = `${groupOf(issue, important)}:${issue.rule}`;
    byId.set(id, [...(byId.get(id) ?? []), issue]);
  }
  const topics = [...byId].map(([id, list]): Topic => {
    const [group = "good", rule = ""] = id.split(":");
    const open = list.filter(isWaiting);
    return {
      id,
      rule,
      group: group as TopicGroup,
      title: topicTitle(rule, list.length),
      open,
      answered: list.filter((i) => !isWaiting(i)),
      must: open.some((i) => i.severity === "blocking"),
    };
  });
  return GROUPS.flatMap(({ group }) =>
    topics.filter((t) => t.group === group).sort((a, b) => Number(b.must) - Number(a.must)),
  );
}

export const openTopics = (topics: Topic[]) => topics.filter((t) => t.open.length > 0);

/** "Done", "2 of 14", or nothing while nobody has started. */
export function topicState(topic: Topic): string {
  const all = topic.open.length + topic.answered.length;
  if (!topic.open.length) return "Done";
  if (topic.answered.length) return `${topic.answered.length} of ${all}`;
  return topic.open.every((i) => i.asked_team_at !== null) ? "With the team" : "";
}

/** One click answers it. Else the user enters something, or the answer needs a closer look first. */
export function answersInOneClick(issue: Issue): boolean {
  return !closesByItself(issue.rule) && !changedByHand(issue) && !asksForPeople(issue) && !isForNow(issue);
}

/** What "nothing to do" means, for kinds where "This is fine" would not say it: for one, and for all of them. */
const FINE: Record<string, [one: string, all: string]> = {
  area_missing_from_file: ["Not in this campaign", "None of the # is in this campaign"],
};

export function fineWords(rule: string, count?: number): string {
  const [one, all] = FINE[rule] ?? ["This is fine", "All # are fine"];
  return count === undefined ? one : all.replace("#", count.toLocaleString("en-US"));
}

/** One answer for the whole topic: the server answers every open question of the rule, so all must be here. */
export function canAnswerTogether(topic: Topic, issues: Issue[]): { yes: boolean; no: boolean } {
  const whole = issues.filter((i) => i.rule === topic.rule && i.status === "open").length === topic.open.length;
  const simple = topic.open.length > 1 && whole && topic.open.every(answersInOneClick);
  return { yes: simple, no: simple && topic.open.every((i) => readFix(i) !== null) };
}
