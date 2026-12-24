import { expect, test, vi } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import { chooseFollowUp, chooseGreeting, foldWhenIdle, mayGreet } from "./greeting";

const t = (key) => en[key];
const since = Date.parse("2026-12-20T10:00:00Z");
const run = (id, templateCode = "STOCK", trigger = "USER") => ({ id, templateCode, trigger });
const note = (more) => ({ id: "n", eventType: "REPORT_READY", objectRef: { id: "1" }, createdAt: "2026-12-20T09:00:00Z", ...more });
const behind = { area: "Area A", values: { behindCount: 2, areaCount: 5 } };
const often = [run("1"), run("2"), run("3")];
const facts = { notifications: [], runs: [], schedules: [], names: { STOCK: "Stock", COVERAGE_BY_BOUNDARY: "Coverage" }, canSchedule: true, since };

test("a report that is ready comes first, then areas behind, then a repeated report", () => {
  const all = { ...facts, notifications: [note()], runs: often, behind };
  expect(chooseGreeting(all, t)).toMatchObject({ text: "Hi! Your report Stock is ready. Do you want to see it?", runId: "1", notificationId: "n" });
  expect(chooseGreeting({ ...all, notifications: [] }, t)).toMatchObject({
    text: "Hi! 2 of 5 areas in Area A are behind. Do you want a report on them?",
    templateCode: "COVERAGE_BY_BOUNDARY",
  });
  expect(chooseGreeting({ ...all, notifications: [], behind: undefined }, t)).toMatchObject({ templateCode: "STOCK" });
});

test("what was said last time makes room for something else, if there is anything", () => {
  const all = { ...facts, notifications: [note()], runs: often, behind: { ...behind, id: "7" } };
  expect(chooseGreeting({ ...all, history: ["READY-1"] }, t)).toMatchObject({ insightId: "7" });
  expect(chooseGreeting({ ...all, history: ["READY-1", "7"] }, t)).toMatchObject({ runId: "1" });
  expect(chooseGreeting({ ...facts, notifications: [note()], runs: [run("1")], history: ["READY-1"] }, t)).toMatchObject({ runId: "1" });
});

test("a report already read, already announced on this page or of another campaign is not mentioned", () => {
  const say = (more, runs = [run("1")]) => chooseGreeting({ ...facts, runs, notifications: [note(more)] }, t);
  expect(say({ readAt: "2026-12-20T09:30:00Z" })).toBeNull();
  expect(say({ createdAt: "2026-12-20T10:01:00Z" })).toBeNull();
  expect(say({}, [run("9")])).toBeNull();
});

test("a schedule is offered only for reports made by hand, not scheduled yet, by a role that may schedule", () => {
  const say = (more) => chooseGreeting({ ...facts, runs: often, ...more }, t);
  expect(say({ runs: often.slice(1) })).toBeNull();
  expect(say({ runs: often.map((item) => ({ ...item, trigger: "SCHEDULE" })) })).toBeNull();
  expect(say({ schedules: [{ templateCode: "STOCK" }] })).toBeNull();
  expect(say({ canSchedule: false })).toBeNull();
});

test("after a report made in the chat a weekly schedule is offered, unless it has one or the role may not", () => {
  const made = run("1");
  expect(chooseFollowUp(made, facts, t)).toMatchObject({ text: "Stock is on its way. Schedule it every week?", run: made });
  expect(chooseFollowUp(made, { ...facts, schedules: [{ templateCode: "STOCK" }] }, t)).toBeNull();
  expect(chooseFollowUp(made, { ...facts, canSchedule: false }, t)).toBeNull();
});

test("with nothing useful to say it says nothing", () => {
  expect(chooseGreeting(facts, t)).toBeNull();
  expect(chooseGreeting({ ...facts, behind: { area: "A", values: { behindCount: 0, areaCount: 5 } } }, t)).toBeNull();
});

test("it waits while a window is open, the user types or the page is hidden", () => {
  const page = ({ hidden = false, dialog = null, typing = false } = {}) => ({
    hidden,
    querySelector: () => dialog,
    activeElement: { matches: () => typing },
  });
  expect(mayGreet(page())).toBe(true);
  expect(mayGreet(page({ hidden: true }))).toBe(false);
  expect(mayGreet(page({ dialog: {} }))).toBe(false);
  expect(mayGreet(page({ typing: true }))).toBe(false);
});

test("the greeting folds after 12 quiet seconds, counted again after it was in use", () => {
  vi.useFakeTimers();
  let held = false;
  const fold = vi.fn();
  const stop = foldWhenIdle(() => held, fold);
  vi.advanceTimersByTime(11000);
  held = true;
  vi.advanceTimersByTime(30000);
  held = false;
  vi.advanceTimersByTime(11000);
  expect(fold).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(fold).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});
