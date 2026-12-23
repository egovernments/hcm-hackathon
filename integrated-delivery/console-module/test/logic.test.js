/* Run with `npm test` (Node 22 or newer). All figures here are made up. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MENU_GROUP, MENU_TEXT, SCREENS, canClearAll, cellLines, cellsByProgrammeCount, choiceKey, isoDay, mapShapes, menuEntries,
  pct, pickWorkerDay, plural, readChoice, ruleText, screenPathIn, shownView, short, visitProgress, withMenuEntries, words, writeChoice,
} from "../src/logic.js";

const store = () => {
  const kept = new Map();
  return { kept, getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
};
const cell = (id, programmes, households, tasks, outline) => ({
  cell: id, programmes, households, tasks: { planned: tasks[0], delivered: tasks[1], not_placed: tasks[2] },
  boundaries: programmes.map((p) => ({ programme_id: p, code: `B-${p}` })), outline,
});
const hex = (lon, lat, r = 0.01) => [0, 60, 120, 180, 240, 300].map((a) => [lon + r * Math.cos(a * Math.PI / 180), lat + r * Math.sin(a * Math.PI / 180)]);

test("small text helpers", () => {
  assert.equal(pct(0.456), "46%");
  assert.equal(pct(0), "0%");
  assert.equal(pct(null), "–");
  assert.equal(pct(undefined), "–");
  assert.equal(short("W-1"), "W-1");
  assert.equal(short("0123456789abcdefghij"), "012345…ghij");
  assert.equal(plural(1, "household"), "1 household");
  assert.equal(plural(0, "household"), "0 households");
  assert.equal(plural(2, "person", "people"), "2 people");
  assert.equal(isoDay(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(words("ADMINISTRATION_SUCCESS"), "Administration success");
});

test("HCM rule text is said in plain words", () => {
  assert.equal(ruleText({ condition: "3<=age<12", product: "SPAQ 1", quantity: 1 }), "Age 3 to 11 months: SPAQ 1 × 1");
  assert.equal(ruleText({ condition: "12 <= age and age <= 59", product: "SPAQ 2", quantity: 1 }), "Age 12 to 59 months: SPAQ 2 × 1");
  assert.equal(ruleText({ condition: "memberCount>=1andmaxCount<=3", product: "Net", quantity: 2 }), "Households of 1 to 3 people: Net × 2");
  assert.equal(ruleText({ condition: "memberCount>=4", product: "Net", quantity: 3 }), "Households of 4 or more people: Net × 3");
  assert.equal(ruleText({ product: "Drops", quantity: 2 }), "Everyone: Drops × 2");
});

test("a rule that is not recognised is shown as written, and a formula quantity is named as one", () => {
  assert.equal(ruleText({ condition: "weight > 10", product: "X", quantity: 1 }), "weight>10: X × 1");
  assert.equal(ruleText({ condition: "", product: "Net", quantity: "MIN(CEIL(memberCount/2), 4)" }),
    "Everyone: Net , quantity by formula MIN(CEIL(memberCount/2), 4)");
});

test("choices are remembered under the names the plain pages use, and forgotten when cleared", () => {
  const s = store();
  assert.equal(choiceKey("worker"), "id.worker");
  assert.equal(readChoice(s, "worker"), null);
  assert.equal(readChoice(s, "supervisorView", "combined"), "combined");
  writeChoice(s, "worker", "W-2");
  assert.equal(s.kept.get("id.worker"), "W-2");
  assert.equal(readChoice(s, "worker", "W-1"), "W-2");
  writeChoice(s, "worker", null);
  assert.equal(s.kept.has("id.worker"), false);
});

test("storage that is switched off does not break the screens", () => {
  const broken = { getItem() { throw new Error("no storage"); }, setItem() { throw new Error("no storage"); }, removeItem() { throw new Error("no storage"); } };
  assert.equal(readChoice(broken, "day", "x"), "x");
  assert.doesNotThrow(() => writeChoice(broken, "day", "2026-12-23"));
  assert.doesNotThrow(() => writeChoice(broken, "day", null));
});

test("a remembered programme view falls back to all programmes when the programme is gone", () => {
  const names = { "PRG-A": "A" };
  assert.equal(shownView("combined", names), "combined");
  assert.equal(shownView("PRG-A", names), "PRG-A");
  assert.equal(shownView("PRG-GONE", names), "combined");
});

test("cells are summed by how many programmes cover them", () => {
  const cells = [cell("c1", ["A"], 4, [5, 2, 1]), cell("c2", ["A", "B"], 3, [6, 0, 0]), cell("c3", ["B"], 2, [1, 1, 0]), cell("c4", [], 7, [0, 0, 0])];
  assert.deepEqual(cellsByProgrammeCount(cells), {
    0: { cells: 1, households: 7, planned: 0, delivered: 0, not_placed: 0 },
    1: { cells: 2, households: 6, planned: 6, delivered: 3, not_placed: 1 },
    2: { cells: 1, households: 3, planned: 6, delivered: 0, not_placed: 0 },
  });
  assert.deepEqual(cellsByProgrammeCount([]), {});
});

test("a cell's description names each programme's boundary and gives counts only", () => {
  const lines = cellLines(cell("c9", ["A", "B"], 1, [3, 1, 2]), { A: "Programme A" });
  assert.deepEqual(lines, ["Cell c9", "Programme A: B-A", "B: B-B", "1 household in the demo set", "Tasks: 3 planned, 1 delivered, 2 not placed"]);
});

test("the map is drawn from cell outlines, inside the drawing, north at the top", () => {
  assert.equal(mapShapes([]), null);
  const south = cell("s", ["A"], 1, [0, 0, 0], hex(10.00, 5.00));
  const north = cell("n", ["A"], 1, [0, 0, 0], hex(10.03, 5.03));
  const shapes = mapShapes([south, north]);
  assert.equal(shapes.W, 640);
  assert.equal(shapes.polygons.length, 2);
  const corners = (p) => p.points.split(" ").map((xy) => xy.split(",").map(Number));
  for (const p of shapes.polygons) {
    assert.equal(corners(p).length, 6);
    for (const [x, y] of corners(p)) assert.ok(x >= 7.9 && x <= 632.1 && y >= 7.9 && y <= shapes.H - 7.9, `${x},${y} is outside`);
  }
  const mid = (p) => corners(p).reduce((sum, c) => [sum[0] + c[0] / 6, sum[1] + c[1] / 6], [0, 0]);
  const [sx, sy] = mid(shapes.polygons[0]), [nx, ny] = mid(shapes.polygons[1]);
  assert.ok(ny < sy, "the northern cell is drawn higher");
  assert.ok(nx > sx, "the eastern cell is drawn to the right");
});

test("a single cell does not divide by zero", () => {
  const one = mapShapes([cell("x", [], 0, [0, 0, 0], [[1, 1], [1, 1], [1, 1]])]);
  assert.ok(one.polygons[0].points.split(" ").every((xy) => xy.split(",").every((n) => Number.isFinite(Number(n)))));
  assert.equal(one.H, 120);
});

test("the worker screen picks the remembered worker and day, or the next day with work", () => {
  const workers = [
    { id: "W-1", visits_by_day: {} },
    { id: "W-2", visits_by_day: { "2026-12-24": 2, "2026-12-22": 1 } },
    { id: "W-3", visits_by_day: { "2026-12-23": 1 } },
  ];
  let r = pickWorkerDay(workers, null, null, "2026-12-23");
  assert.equal(r.me.id, "W-2");                                  // first worker with visits
  assert.deepEqual(r.days, ["2026-12-22", "2026-12-24"]);
  assert.equal(r.on, "2026-12-24");                              // next day from today
  assert.deepEqual(r.withWork.map((w) => w.id), ["W-2", "W-3"]);
  r = pickWorkerDay(workers, "W-3", "2026-12-23", "2026-12-23");
  assert.deepEqual([r.me.id, r.on], ["W-3", "2026-12-23"]);
  r = pickWorkerDay(workers, "W-2", "2026-12-30", "2026-12-28");  // remembered day gone, all work in the past
  assert.equal(r.on, "2026-12-22");
  r = pickWorkerDay(workers, "W-1", null, "2026-12-23");          // a worker with nothing planned
  assert.deepEqual([r.me.id, r.on, r.days.length], ["W-1", null, 0]);
  r = pickWorkerDay(workers, "W-GONE", null, "2026-12-23");
  assert.equal(r.me.id, "W-2");
  assert.deepEqual(pickWorkerDay([], "W-1", null, "2026-12-23"), { withWork: [], me: null, days: [], on: null });
});

test("progress through a day's visits", () => {
  const visits = [
    { id: "V1", tasks: [{ state: "DONE", programme_id: "A" }, { state: "DONE", programme_id: "B" }] },
    { id: "V2", tasks: [{ state: "DONE", programme_id: "A" }, { state: "ASSIGNED", programme_id: "B" }] },
    { id: "V3", tasks: [{ state: "ASSIGNED", programme_id: "A" }] },
  ];
  const p = visitProgress(visits);
  assert.deepEqual([p.all.length, p.done, p.next.id, p.programmes], [5, 3, "V2", 2]);
  const finished = visitProgress([visits[0]]);
  assert.deepEqual([finished.done, finished.next], [2, undefined]);
  assert.deepEqual(visitProgress([]), { all: [], done: 0, next: undefined, programmes: 0 });
});

test("the four screens each get a home-card link and a side-menu entry with a label", () => {
  const entries = menuEntries("console");
  assert.equal(entries.length, 8);
  assert.deepEqual(SCREENS.map((s) => s.code), ["programme", "supervisor", "worker", "supply"]);
  for (const s of SCREENS) {
    const mine = entries.filter((e) => e.navigationURL === `/console/employee/project/integrated-delivery/${s.code}`);
    assert.deepEqual(mine.map((e) => e.url).sort(), ["card", "url"]);
    const card = mine.find((e) => e.url === "card");
    assert.equal(card.parentModule, MENU_GROUP);
    assert.equal(MENU_TEXT[card.displayName], s.name);
    assert.equal(MENU_TEXT[`${MENU_GROUP}_LINK_${card.displayName}`], s.name);
    assert.ok(mine.every((e) => e.path.startsWith(`${MENU_GROUP}.`) && e.enabled));
  }
  assert.equal(new Set(entries.map((e) => e.id)).size, 8);
  assert.equal(screenPathIn(undefined, "worker"), "/console/employee/project/integrated-delivery/worker");
  assert.equal(screenPathIn("other", "supply"), "/other/employee/project/integrated-delivery/supply");
});

test("the entries are added whatever HCM returned for the user's roles", () => {
  const extra = menuEntries("console");
  const some = { isLoading: false, data: { actions: [{ id: 1, url: "url" }], other: true } };
  const out = withMenuEntries(some, extra);
  assert.equal(out.data.actions.length, 9);
  assert.deepEqual(out.data.actions[0], { id: 1, url: "url" });
  assert.equal(out.data.other, true);
  assert.equal(some.data.actions.length, 1);                                         // the shell's own answer is not changed
  assert.equal(withMenuEntries({ isLoading: false, data: { actions: [] } }, extra).data.actions.length, 8);   // role with no entries
  assert.equal(withMenuEntries({ isLoading: false, data: {} }, extra).data.actions.length, 8);
  assert.equal(withMenuEntries({ isLoading: false, data: undefined, isError: true }, extra).data.actions.length, 8);   // refused or failed
  assert.equal(withMenuEntries(undefined, extra).data.actions.length, 8);
  const loading = { isLoading: true, data: undefined };
  assert.equal(withMenuEntries(loading, extra), loading);                             // left alone until the answer is in
});

test("clearing all requests is offered only where the service asks for no key", () => {
  assert.equal(canClearAll({ reset_allowed: true, access_key_needed: false }), true);
  assert.equal(canClearAll({ reset_allowed: true, access_key_needed: true, console_signin: true }), false);
  assert.equal(canClearAll({ reset_allowed: false, access_key_needed: false }), false);
  assert.equal(canClearAll(null), false);
});
