// Words and counts of a collection: what a state is called, how far everybody is, what to send. No UI here.

import type { AreaFacts, AreaState, Candidate, CollectArea, Collection, PersonSource } from "../api/collectTypes";
import { plural, type Tone } from "../labels";
import { hashOf } from "../route";

/** Red is only for late. */
export const STATES: Record<AreaState, { text: string; tone: Tone; group: Group }> = {
  nobody: { text: "Needs a person", tone: "amber", group: "nobody" },
  no_link_yet: { text: "No link yet", tone: "amber", group: "not_started" },
  link_off: { text: "Link switched off", tone: "amber", group: "not_started" },
  link_ready: { text: "Link ready", tone: "blue", group: "not_started" },
  opened: { text: "Opened", tone: "blue", group: "not_started" },
  started: { text: "Filling in", tone: "blue", group: "filling_in" },
  sent_back: { text: "Sent back", tone: "blue", group: "filling_in" },
  submitted: { text: "Waiting for you", tone: "amber", group: "waiting" },
  accepted: { text: "Accepted", tone: "green", group: "accepted" },
};

/** The states a map can show at one glance. */
export type Group = "waiting" | "filling_in" | "not_started" | "nobody" | "accepted";

/** In the order of the list: first what waits for the planner. The colours differ for colour-blind people too. */
export const GROUPS: Record<Group, { text: string; colour: string; isDark?: boolean }> = {
  waiting: { text: "Waiting for you", colour: "#E8930C" },
  nobody: { text: "Needs a person", colour: "#C3CBD5" },
  filling_in: { text: "Filling in", colour: "#2350B5", isDark: true },
  not_started: { text: "Not started", colour: "#8FAAE3" },
  accepted: { text: "Accepted", colour: "#1C7A4D", isDark: true },
};

/** What the list and the map show; "late" goes across the groups. */
export type Filter = Group | "late";

export function groupOf(area: Pick<CollectArea, "state">): Group {
  return STATES[area.state].group;
}

export function isShown(area: CollectArea, filter: Filter | null): boolean {
  return filter === null || (filter === "late" ? area.is_late : groupOf(area) === filter);
}

/** First what waits for the planner, an answer or a choice; then who is late, then by how far they are; then by name. */
export function inOrder(areas: CollectArea[]): CollectArea[] {
  const groups = Object.keys(GROUPS);
  const place = (a: CollectArea) => {
    const group = groups.indexOf(groupOf(a));
    return group <= groups.indexOf("nobody") ? group : a.is_late ? groups.length : groups.length + group;
  };
  return [...areas].sort((a, b) => place(a) - place(b) || a.boundary_name.localeCompare(b.boundary_name));
}

/** Why nobody can have a link yet; null: they can. */
export function whatIsMissing(collection: Pick<Collection, "form" | "deadline">): "form" | "deadline" | null {
  if (!collection.form?.finished_at) return "form";
  return collection.deadline ? null : "deadline";
}

export function stateText(area: CollectArea, collection: Pick<Collection, "form" | "deadline">): string {
  if (area.state !== "no_link_yet") return STATES[area.state].text;
  return whatIsMissing(collection) === "deadline" ? "Needs a deadline" : "Form not finished";
}

/** The people in the answers that were sent, and how that compares with the last campaign of the same areas. */
export function peopleCounted(
  areas: CollectArea[],
  facts: ReadonlyMap<string, AreaFacts>,
): { people: number; percent: number | null } {
  const sent = areas.filter((a) => ANSWERED.includes(a.state) && a.people !== null);
  const sum = (list: CollectArea[], of: (a: CollectArea) => number) => list.reduce((n, a) => n + of(a), 0);
  const last = (a: CollectArea) => facts.get(a.boundary_code)?.last_people ?? 0;
  const known = sent.filter((a) => last(a) > 0);
  const before = sum(known, last);
  return {
    people: sum(sent, (a) => a.people ?? 0),
    percent: before ? Math.round((sum(known, (a) => a.people ?? 0) / before - 1) * 100) : null,
  };
}

/** "+3%", "-12%", "the same" */
export function changeInWords(percent: number): string {
  return percent === 0 ? "the same" : `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`;
}

const ANSWERED: AreaState[] = ["submitted", "accepted"];
const DAY_MS = 24 * 60 * 60 * 1000;

/** "6 days left", "today is the last day", "2 days ago" */
export function timeLeft(deadline: string, now: Date = new Date()): string {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${deadline}T00:00:00Z`) - today) / DAY_MS);
  if (days === 0) return "today is the last day";
  return days > 0 ? `${plural(days, "day")} left` : `${plural(-days, "day")} ago`;
}

export interface Progress {
  answered: number;
  accepted: number;
  toLookAt: number;
  late: number;
  nobody: number;
  /** Accepted, but the plan was made before. */
  notInPlan: number;
}

export function progressOf(areas: CollectArea[]): Progress {
  const count = (test: (a: CollectArea) => boolean) => areas.filter(test).length;
  return {
    answered: count((a) => ANSWERED.includes(a.state)),
    accepted: count((a) => a.state === "accepted"),
    toLookAt: count((a) => a.state === "submitted"),
    late: count((a) => a.is_late),
    nobody: count((a) => a.state === "nobody"),
    notInPlan: count((a) => a.state === "accepted" && !a.in_plan),
  };
}

/** "9 of 13 health areas answered, 2 late, 1 has nobody" */
export function progressInWords(areas: CollectArea[]): string {
  const { answered, late, nobody } = progressOf(areas);
  return [
    `${answered} of ${plural(areas.length, "health area")} answered`,
    ...(late ? [`${late} late`] : []),
    ...(nobody ? [`${nobody} ${nobody === 1 ? "has" : "have"} nobody`] : []),
  ].join(", ");
}

/** Where a plan opens that has no numbers yet: the first thing that is still to do. */
export function firstStepOf(collection: Collection): "form" | "answers" {
  return collection.form?.finished_at ? "answers" : "form";
}

/** How we know who answers. */
export const SOURCES: Record<PersonSource, string> = {
  hcm: "from HCM",
  last_plan: "from the last plan",
  planner: "added by you",
};

/** The same rule as on the server: nobody is there, and exactly one person is known. */
export function canBeFilledIn(area: CollectArea, candidates: ReadonlyMap<string, Candidate[]>): boolean {
  return area.person_name === null && candidates.get(area.boundary_code)?.length === 1;
}

/** The one thing that helps a health area on. "open": nothing to do, only to look. */
export function nextFor(area: CollectArea): "look" | "choose" | "message" | "remind" | "open" {
  if (area.state === "submitted") return "look";
  if (area.state === "nobody") return "choose";
  if (area.state === "accepted" || !area.token) return "open";
  return area.state === "link_ready" ? "message" : "remind";
}

/** "2026-12-31" → "31 December 2026", the same day in every time zone. */
export function dayInWords(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function linkOf(token: string, place: Pick<Location, "origin" | "pathname"> = window.location): string {
  return `${place.origin}${place.pathname}#${hashOf({ page: "fill", token })}`;
}

type Ask = Pick<CollectArea, "boundary_name" | "person_name" | "state" | "comment"> & { token: string };

/** The message that goes with a link; the planner sends it the way they like. */
export function messageFor(area: Ask, collection: Pick<Collection, "deadline" | "message">, link: string): string {
  const by = collection.deadline ? ` by ${dayInWords(collection.deadline)}` : "";
  return [
    `Hello ${area.person_name ?? ""},`.replace(" ,", ","),
    `Please fill in the campaign form for ${area.boundary_name}${by}.`,
    ...(collection.message ? [collection.message] : []),
    `Open this link, no password is needed: ${link}`,
    "The link is only for you. Please do not pass it on.",
  ].join("\n");
}

/** Everybody whose link was not opened yet, one message after the other. Each is only for its person. */
export function allMessages(areas: CollectArea[], collection: Pick<Collection, "deadline" | "message">): string[] {
  return areas.flatMap((area) => {
    const { token } = area;
    if (!token || nextFor(area) !== "message") return [];
    return [
      `--- To ${area.person_name}, ${area.boundary_name} ---\n${messageFor({ ...area, token }, collection, linkOf(token))}`,
    ];
  });
}

export function reminderFor(area: Ask, collection: Pick<Collection, "deadline" | "message">, link: string): string {
  const by = collection.deadline ? ` We need it by ${dayInWords(collection.deadline)}.` : "";
  const why =
    area.state === "sent_back"
      ? `Please look at your answers for ${area.boundary_name} again: ${area.comment ?? ""}`.trim()
      : `The campaign form for ${area.boundary_name} is not sent yet.${by}`;
  return [`Hello ${area.person_name ?? ""},`.replace(" ,", ","), why, `Your link: ${link}`].join("\n");
}
