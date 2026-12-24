import { expect, it } from "vitest";
import type { AreaState } from "../api/collectTypes";
import { makeArea, makeCollection, makeForm } from "../test/collectFixtures";
import {
  canBeFilledIn,
  changeInWords,
  firstStepOf,
  inOrder,
  isShown,
  linkOf,
  messageFor,
  nextFor,
  peopleCounted,
  progressInWords,
  progressOf,
  reminderFor,
  stateText,
  timeLeft,
} from "./collect";

const PLACE = { origin: "https://plan.example", pathname: "/" };
const ASK = { ...makeArea(), token: "ca_a.1.sig" };
const LINK = linkOf(ASK.token, PLACE);

it("counts how far everybody is", () => {
  const areas = [
    makeArea({ state: "accepted", in_plan: true }),
    makeArea({ state: "accepted" }),
    makeArea({ state: "submitted" }),
    makeArea({ state: "started", is_late: true }),
    makeArea({ state: "nobody" }),
  ];
  expect(progressInWords(areas)).toBe("3 of 5 health areas answered, 1 late, 1 has nobody");
  expect(progressOf(areas)).toMatchObject({ accepted: 2, toLookAt: 1, notInPlan: 1 });
  expect(progressInWords([makeArea()])).toBe("0 of 1 health area answered");
});

it("opens a plan at the first thing to do", () => {
  expect(firstStepOf(makeCollection({ form: null }))).toBe("form");
  expect(firstStepOf(makeCollection({ form: makeForm({ finished_at: null }) }))).toBe("form");
  expect(firstStepOf(makeCollection({ deadline: null, links_are_ready: false }))).toBe("answers");
  expect(firstStepOf(makeCollection())).toBe("answers");
});

it("writes a message with the link, the day and the words of the planner", () => {
  expect(LINK).toBe("https://plan.example/#/fill/ca_a.1.sig");
  const text = messageFor(ASK, { deadline: "2026-12-31", message: "Count everybody." }, LINK);
  expect(text).toContain("Hello Test Person,");
  expect(text).toContain("for HA Alpha by 31 December 2026.");
  expect(text).toContain("Count everybody.");
  expect(text).toContain(LINK);
});

it("a reminder says what is missing, or what to look at again", () => {
  const collection = { deadline: "2026-12-31", message: null };
  expect(reminderFor(ASK, collection, LINK)).toContain("is not sent yet. We need it by 31 December 2026.");
  const back = reminderFor({ ...ASK, state: "sent_back", comment: "Count Kalgoa 1." }, collection, LINK);
  expect(back).toContain("look at your answers for HA Alpha again: Count Kalgoa 1.");
});

it("puts first what waits for the planner, an answer or a choice, then who is late", () => {
  const area = (boundary_name: string, state: Parameters<typeof makeArea>[0] = {}) =>
    makeArea({ boundary_name, ...state });
  const areas = [
    area("Accepted", { state: "accepted" }),
    area("Nobody", { state: "nobody" }),
    area("Late", { state: "opened", is_late: true }),
    area("B sent", { state: "submitted" }),
    area("A sent", { state: "submitted" }),
    area("Started", { state: "started" }),
  ];
  expect(inOrder(areas).map((a) => a.boundary_name)).toEqual([
    "A sent",
    "B sent",
    "Nobody",
    "Late",
    "Started",
    "Accepted",
  ]);
  expect(areas.filter((a) => isShown(a, "late")).map((a) => a.boundary_name)).toEqual(["Late"]);
  expect(areas.filter((a) => isShown(a, "waiting"))).toHaveLength(2);
  expect(areas.filter((a) => isShown(a, null))).toHaveLength(6);
});

it("knows the one thing to do next", () => {
  const next = (state: AreaState, token: string | null = "code") => nextFor(makeArea({ state, token }));
  expect([next("nobody", null), next("no_link_yet", null), next("link_off", null)]).toEqual(["choose", "open", "open"]);
  expect([next("link_ready"), next("opened"), next("sent_back")]).toEqual(["message", "remind", "remind"]);
  expect([next("submitted"), next("accepted")]).toEqual(["look", "open"]);
});

it("fills in only where nobody is and one person is known", () => {
  const person = { name: "Amina Demo", source: "hcm" as const, hcm_user_id: "u", roles: [] };
  const known = (count: number) => new Map([["TST_HA_A", Array.from({ length: count }, () => person)]]);
  const empty = makeArea({ state: "nobody", person_name: null });
  expect([0, 1, 2].map((n) => canBeFilledIn(empty, known(n)))).toEqual([false, true, false]);
  expect(canBeFilledIn(makeArea({ state: "nobody", said_not_mine: true }), known(1))).toBe(false);
});

it("says why there is no link yet, and never that one is ready", () => {
  const area = makeArea({ state: "no_link_yet", token: null });
  expect(stateText(area, makeCollection({ deadline: null }))).toBe("Needs a deadline");
  expect(stateText(area, makeCollection({ form: makeForm({ finished_at: null }) }))).toBe("Form not finished");
  expect(stateText(makeArea(), makeCollection())).toBe("Link ready");
});

it("compares the people only where the last campaign is known", () => {
  const fact = (boundary_code: string, last_people: number | null) => ({ boundary_code, villages: 3, last_people });
  const facts = new Map([fact("A", 1000), fact("B", null), fact("C", 500)].map((f) => [f.boundary_code, f]));
  const areas = [
    makeArea({ boundary_code: "A", state: "accepted", people: 1100 }),
    makeArea({ boundary_code: "B", state: "submitted", people: 200 }),
    makeArea({ boundary_code: "C", state: "started" }), // not sent: its numbers do not count
  ];
  expect(peopleCounted(areas, facts)).toEqual({ people: 1300, percent: 10 });
  expect(peopleCounted([], facts)).toEqual({ people: 0, percent: null });
  expect([changeInWords(10), changeInWords(-4), changeInWords(0)]).toEqual(["+10%", "−4%", "the same"]);
});

it("counts the days that are left", () => {
  const noon = new Date(2026, 11, 24, 12);
  expect(timeLeft("2026-12-30", noon)).toBe("6 days left");
  expect(timeLeft("2026-12-25", noon)).toBe("1 day left");
  expect(timeLeft("2026-12-24", new Date(2026, 11, 24, 23, 59))).toBe("today is the last day");
  expect(timeLeft("2026-12-22", noon)).toBe("2 days ago");
});
