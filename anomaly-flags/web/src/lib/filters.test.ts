import { describe, expect, it } from "vitest";
import { flag, worker } from "../test/fixtures";
import {
  NO_FILTER,
  dayNow,
  filterFlags,
  groupByWorker,
  sortFlags,
  sortWorkers,
  waitedMinutes,
  waiting,
} from "./filters";

const all = [
  flag(1, { severity: "LOW", status: "OPEN", flagged_sim: 10 }),
  flag(2, { severity: "HIGH", status: "IN_REVIEW", flagged_sim: 5 }),
  flag(3, { severity: "HIGH", status: "OPEN", flagged_sim: 20 }),
  flag(4, { status: "CLOSED" }),
  flag(5, { status: "DISMISSED" }),
  flag(6, { status: "SUPERSEDED" }),
  flag(7, { rule_id: "RATE", worker_id: "W-09", title: "9 deliveries within one minute" }),
];

describe("filterFlags", () => {
  it("shows only work that needs action by default, and never superseded flags", () => {
    expect(filterFlags(all, NO_FILTER).map((f) => f.id)).toEqual([1, 2, 3, 7]);
    expect(filterFlags(all, { ...NO_FILTER, scope: "all" }).map((f) => f.id)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(filterFlags(all, { ...NO_FILTER, scope: "finished" }).map((f) => f.id)).toEqual([4, 5]);
  });
  it("filters by severity, rule and text (flag number, title, worker, rule name)", () => {
    expect(filterFlags(all, { ...NO_FILTER, severity: "HIGH" }).map((f) => f.id)).toEqual([2, 3]);
    expect(filterFlags(all, { ...NO_FILTER, rule: "RATE" }).map((f) => f.id)).toEqual([7]);
    expect(filterFlags(all, { ...NO_FILTER, text: "w-09" }).map((f) => f.id)).toEqual([7]);
    expect(filterFlags(all, { ...NO_FILTER, text: "#3" }).map((f) => f.id)).toEqual([3]);
    expect(filterFlags(all, { ...NO_FILTER, text: "within one minute" }).map((f) => f.id)).toEqual([7]);
    expect(filterFlags(all, { ...NO_FILTER, text: "  " }).length).toBe(4);
  });
});

describe("sortFlags", () => {
  it("puts the most serious first, then the one raised earliest, whatever the status, without changing the input", () => {
    const input = filterFlags(all, NO_FILTER);
    const ids = sortFlags(input).map((f) => f.id);
    expect(ids).toEqual([2, 3, 7, 1]);
    expect(input.map((f) => f.id)).toEqual([1, 2, 3, 7]);
  });
});

describe("sortWorkers", () => {
  const ws = [worker("W-02", { deliveries: 5 }), worker("W-01", { deliveries: 9 }), worker("W-03", { deliveries: 9 })];
  it("sorts by a column in either direction with the id as tie-break", () => {
    expect(sortWorkers(ws, "id", false).map((w) => w.id)).toEqual(["W-01", "W-02", "W-03"]);
    expect(sortWorkers(ws, "deliveries", true).map((w) => w.id)).toEqual(["W-03", "W-01", "W-02"]);
    expect(sortWorkers(ws, "deliveries", false).map((w) => w.id)).toEqual(["W-02", "W-01", "W-03"]);
  });
});

describe("grouping and waiting", () => {
  it("makes one group per worker, in the order of the most serious flag", () => {
    const flags = [
      flag(1, { worker_id: "W-08", severity: "HIGH" }),
      flag(2, { worker_id: "W-03" }),
      flag(3, { worker_id: "W-08" }),
    ];
    expect(groupByWorker(sortFlags(flags)).map((g) => [g.worker, g.flags.map((f) => f.id)])).toEqual([
      ["W-08", [1, 3]],
      ["W-03", [2]],
    ]);
  });
  it("counts only flags nobody has started, longest first, and stops the clock at the end of the day", () => {
    expect(waiting(all).map((f) => f.id)).toEqual([1, 3, 7]);
    expect(dayNow({ sim_now: 900, sim_end: 700 })).toBe(700);
    expect(waitedMinutes(flag(1, { flagged_sim: 100 }), 700)).toBe(10);
    expect(waitedMinutes(flag(1, { flagged_sim: 900 }), 700)).toBe(0);
  });
});
