// What must hold for the simulation, written against the design and by hand calculation. Used twice: on the real modules (sim.test.mjs)
// and on copies with one rule broken on purpose (faults.test.mjs), where at least one check has to notice.
import assert from "node:assert/strict";
import { USED, WARDS } from "../public/js/assumptions.js";

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a}, expected ${b}`), SEEDS = Array.from({ length: 12 }, (_, i) => i + 1), NAMES = ["paper", "hcm", "engine"];
const phones = (n, flat = 0.5, at = 600) => Array.from({ length: n }, () => ({ flat, at })), home = (more) => ({ out: 0.9, refuse: 0.9, again: 0.9, ...more }), homes = (n, more) => Array.from({ length: n }, () => home(more));
// One team of 4 people, 4 km away, 40 families who all take the medicine, 6 doses in the bag. One visit every 10 minutes for the team.
const small = (more = {}) => ({ far: 1, signal: 0.5, workers: 4, bag: 6, phones: phones(4), stops: homes(40).map((h) => ({ home: h })), ...more });
const V = { ...USED, visit: 40, short: 0, stops: 0, word: 0, self: 0, yes: 1, settle: 0, flat: 0, read: 1, paper: 2 }; // 4 km, 4 km/h: an hour's walk. Decides 10, ready 20, rides 12 minutes
// Teams as in the world, but by hand. In 8 hours of work 4 people make 48 visits.
const team = (id, more = {}) => ({ id, ward: "Belozu", number: id + 1, workers: 4, far: 1, signal: 0.5, self: 0.9, homes: homes(192), phones: Array.from({ length: 4 }, () => phones(4)), shortFrom: Infinity, bag: Infinity, stopsFrom: Infinity, ...more });
const world = (...teams) => ({ seed: 7, days: 4, teams, spare: [0.5, 0.5, 0.5, 0.5] });
const worked = (r, i = 0) => r.state[i].days.map((d) => (d ? d.visits.length : 0));

export const CHECKS = {
  "the same seed gives the same round, another seed another one"({ makeWorld, runRound, manyRounds }) {
    const one = (s) => { const { state, evenings, ...brief } = runRound(makeWorld(s, USED, 4), USED, "engine"); return JSON.stringify([brief, state.map((t) => t.next)]); };
    for (const s of SEEDS) assert.equal(one(s), one(s));
    assert.equal(new Set(SEEDS.map(one)).size, SEEDS.length); assert.deepEqual(manyRounds(3), manyRounds(3));
  },
  "the district is the one from the data"({ makeWorld }) {
    const { teams } = makeWorld(1, USED, 4), of = (list, f) => list.reduce((n, t) => n + f(t), 0);
    assert.equal(teams.length, 20); assert.equal(of(teams, (t) => t.workers), 86); assert.equal(of(teams, (t) => t.homes.length), 4 * 1109);
    for (const w of WARDS) assert.equal(of(teams.filter((t) => t.ward === w.name), (t) => t.homes.length), 4 * w.visits);
  },
  "the first shortage is in Belozu on day 1, and as many teams have a problem as asked for"({ makeWorld }) {
    for (const s of SEEDS) { const { teams } = makeWorld(s, { short: 3, stops: 2 }, 4), short = teams.filter((t) => t.shortFrom < 4), stops = teams.filter((t) => t.stopsFrom < 4); assert.equal(short.length, 3); assert.equal(stops.length, 2); assert.ok(short.some((t) => t.ward === "Belozu" && t.shortFrom === 0)); assert.ok(!short.some((t) => stops.includes(t))); }
    assert.equal(makeWorld(1, { short: 0, stops: 0 }, 4).teams.filter((t) => t.shortFrom < 4 || t.stopsFrom < 4).length, 0);
  },
  "all cases meet the same families, with the same answer at every door"({ makeWorld, runRound }) {
    for (const s of SEEDS) {
      const w = makeWorld(s, USED, 4), before = JSON.stringify(w), fates = new Map();
      for (const c of NAMES) for (const t of runRound(w, USED, c).state) for (const d of t.days) for (const x of d?.visits ?? []) { const m = fates.get(x.home) ?? {}; assert.equal(m[x.second] ?? x.fate, x.fate); m[x.second] = x.fate; fates.set(x.home, m); }
      assert.equal(JSON.stringify(w), before, "a run changed the world");
    }
  },
  "nothing is free: nobody is added, nobody works longer, no family is counted twice"({ makeWorld, runRound, drawValues }) {
    for (const s of SEEDS) { const v = drawValues(s), w = makeWorld(s, v, 4); for (const c of NAMES) {
      const r = runRound(w, v, c), seen = new Map();
      for (let day = 0; day < 4; day++) { const at = r.state.map((t) => t.days[day]), idle = w.teams.filter((_, i) => !at[i]).reduce((n, t) => n + t.workers, 0); assert.ok(at.reduce((n, d) => n + (d?.workers ?? 0), 0) <= 86); assert.ok(idle || at.reduce((n, d) => n + d.workers, 0) === 86);
        for (const d of at) if (d) { assert.ok(d.visits.every((x) => x.at <= d.stop + 1e-9 && x.at > d.start)); d.visits.forEach((x, n) => { if (n) assert.ok(x.at - d.visits[n - 1].at >= v.visit / d.workers - 1e-6); }); } }
      for (const t of r.state) for (const d of t.days) for (const x of d?.visits ?? []) { const list = seen.get(x.home) ?? []; list.push(x); seen.set(x.home, list); }
      for (const list of seen.values()) { assert.ok(list.length <= 2); if (list.length === 2) assert.ok(list[0].fate === "out" && list[1].second); }
    } }
  },
  "without any signal the engine changes nothing during the day"({ manyRounds }) {
    for (const r of manyRounds(40, { sms: 0 }, { days: 1 })) for (const c of ["hcm", "paper"]) for (const k of ["treated", "lost", "toKnow"]) assert.equal(r.engine[k], r[c][k]);
  },
  "where a call already works, the engine changes nothing during the day"({ manyRounds }) {
    for (const r of manyRounds(40, { sms: 0.6, phone: 0.6 }, { days: 1 })) { assert.equal(r.engine.treated, r.hcm.treated); assert.equal(r.engine.lost, r.hcm.lost); }
  },
  "within a day the engine never makes it worse, and sometimes better; phones alone change nothing"({ manyRounds }) {
    const rounds = manyRounds(60, {}, { days: 1 }); for (const r of rounds) { assert.ok(r.engine.treated >= r.hcm.treated); assert.ok(r.engine.lost <= r.hcm.lost + 1e-9); assert.equal(r.paper.treated, r.hcm.treated); }
    assert.ok(rounds.some((r) => r.engine.treated > r.hcm.treated));
  },
  "somebody who reads the report every evening does just as well as the engine"({ manyRounds }) {
    for (const r of manyRounds(25, { sms: 0, read: 0, yes: 1 })) for (const k of ["treated", "neverBack", "toAct", "lost"]) assert.equal(r.engine[k], r.hcm[k]);
  },
  "if nobody ever says yes and no SMS gets out, the engine does nothing"({ manyRounds }) {
    for (const r of manyRounds(25, { sms: 0, yes: 0, read: 3, paper: 3 })) for (const k of ["treated", "neverBack", "lost"]) { assert.equal(r.engine[k], r.hcm[k], k); if (k === "treated") assert.equal(r.paper[k], r.hcm[k]); }
  },
  "without flat phones and with paper that needs no time, paper and phones are the same"({ manyRounds }) {
    for (const r of manyRounds(20, { paper: 0, flat: 0 })) for (const k of ["treated", "neverBack", "toAct"]) assert.equal(r.paper[k], r.hcm[k]);
    assert.ok(manyRounds(20, { paper: 2, read: 0 }).some((r) => r.paper.treated !== r.hcm.treated));
  },

  "by hand, one day: someone walks to the hub"({ teamDay }) {
    const r = teamDay(small(), V, { sms: false, spare: true }), s = r.shortage;
    near(s.empty, 540, "empty at 9:00"); near(s.knows, 600, "hub knows at 10:00"); assert.equal(s.how, "walked"); assert.equal(s.by, "rider"); near(s.sent, 630, "rider leaves"); near(s.arrives, 642, "arrives");
    near(r.lost, (102 * 4) / 60, "hours lost"); assert.equal(r.treated, 37); near(r.visits.at(-1).at, 952, "last visit"); // at the hub by 17:00 means stopping at 16:00
  },
  "by hand, one day: an SMS gets out, or a call"({ teamDay }) {
    const r = teamDay(small(), V, { sms: true, spare: true }), s = r.shortage; near(s.knows, 545, "hub knows at 9:05"); assert.equal(s.how, "sms"); near(s.arrives, 587, "arrives"); near(r.lost, (47 * 4) / 60, "hours lost"); assert.equal(r.treated, 40);
    const call = teamDay(small({ signal: 0.1 }), V, { sms: false, spare: true }).shortage; assert.equal(call.how, "phone"); near(call.arrives, 587, "arrives");
  },
  "by hand, one day: close to the hub, carrying it back is quicker than the rider"({ teamDay }) {
    const at = (sms) => teamDay(small({ far: 0.25 }), { ...V, ready: 45 }, { sms, spare: true }).shortage, a = at(false), b = at(true); // 1 km: 15 minutes on foot, 3 by rider
    near(a.arrives - a.empty, 15 + 10 + 15, "today"); near(b.arrives - b.empty, 15 + 15, "engine"); assert.equal(a.by, "foot"); assert.equal(b.by, "foot");
  },
  "by hand, one day: a flat phone sends nothing"({ teamDay }) {
    const list = [{ flat: 0.01, at: 500 }, ...phones(3, 0.9)], day = () => teamDay(small({ phones: list }), { ...V, flat: 0.1 }, { sms: true, spare: true }), r = day();
    assert.equal(r.shortage.how, "walked"); assert.equal(r.visits.filter((x) => x.flat).length, Math.ceil(r.visits.length / 4));
    list[0].at = 599; assert.equal(day().shortage.how, "sms"); // went flat only after the message
  },
  "by hand, one day: nothing to spare, the team waits until the end"({ teamDay }) {
    for (const sms of [false, true]) { const r = teamDay(small(), V, { sms, spare: false }); assert.equal(r.treated, 6); assert.equal(r.shortage.arrives, null); near(r.lost, (420 * 4) / 60, "hours lost"); }
  },
  "by hand, one day: out and refused use up no medicine; a second visit has its own answer"({ teamDay }) {
    const at = { sms: false, spare: true }, r = teamDay(small({ bag: 2, stops: [{ out: 0.01 }, { refuse: 0.01 }, {}, {}].map((m) => ({ home: home(m) })) }), V, at); assert.deepEqual(r.visits.map((x) => x.fate), ["out", "refused", "treated", "treated"]); assert.equal(r.shortage, null);
    const again = (a) => teamDay(small({ stops: [{ home: home({ out: 0.01, again: a }), second: true }] }), V, at).visits[0].fate; assert.equal(again(0.1), "out"); assert.equal(again(0.5), "treated");
  },

  "by hand, four days: who learns when, and refills when"({ runRound }) {
    const w = world(team(0, { shortFrom: 0, bag: 6 })), at = (c, v = V) => runRound(w, v, c);
    assert.equal(at("engine").toAct, 1); assert.equal(at("hcm").toAct, 2); assert.equal(at("paper").toAct, 4); assert.equal(at("paper").unsolved, 1);
    assert.equal(at("paper", { ...V, word: 1 }).toAct, 1); // heard of anyway
    assert.deepEqual(worked(at("engine")), [43, 48, 48, 48]); // 6 visits, 47 minutes without medicine, then 37 more
    w.spare[1] = 0.95; assert.equal(at("engine").toAct, 2); // no medicine to spare on the second day
  },
  "by hand, four days: a team that stopped goes out again once somebody asks"({ runRound }) {
    const w = world(team(0, { stopsFrom: 1 })), days = (c, v = V) => worked(runRound(w, v, c)).map((n) => n > 0);
    assert.deepEqual(days("engine"), [true, false, true, true]); assert.deepEqual(days("hcm"), [true, false, false, true]); assert.deepEqual(days("paper"), [true, false, false, false]); assert.deepEqual(days("paper", { ...V, word: 1 }), [true, false, true, true]);
  },
  "by hand, four days: a second visit costs a new one, so without time left nobody goes back"({ runRound }) {
    const full = world(team(0, { homes: [...homes(10, { out: 0.01 }), ...homes(182)] })), r = runRound(full, V, "engine"); assert.equal(r.visits, 192); assert.equal(r.neverBack, 10); assert.equal(r.treated, 182);
    const time = world(team(0, { homes: [...homes(10, { out: 0.01 }), ...homes(174)] })), a = runRound(time, V, "engine"); assert.equal(a.neverBack, 2); assert.equal(a.treated, 182); // time for 8 of 10
    assert.equal(runRound(time, V, "hcm").neverBack, 2); assert.equal(runRound(time, V, "paper").neverBack, 10); assert.equal(runRound(time, { ...V, self: 1 }, "paper").neverBack, 2); // or they go by themselves
  },
  "by hand, four days: helpers move from a team that is nearly done to one that is behind, and lose time"({ runRound }) {
    const w = world(team(0, { homes: homes(96) }), team(1, { homes: homes(240) })), r = runRound(w, V, "engine");
    assert.deepEqual(r.state.map((s) => s.days[1].workers), [2, 6]); assert.equal(r.treated, 336); assert.equal(runRound(w, V, "paper").treated, 96 + 192);
    const slow = runRound(w, { ...V, settle: 90 }, "engine").state[1].days[1]; near(slow.visits[0].at, 480 + (2 * 90) / 6 + 40 / 6, "first visit with helpers"); assert.equal(slow.visits.length, 67); // 450 minutes, one visit every 6:40
  },
  "a flat phone's records come a day later, and the planner doesn't take that for a slow day"({ runRound, makePlan }) {
    const w = world(team(0, { homes: [...homes(12, { out: 0.01 }), ...homes(150)] })); w.teams[0].phones[2] = phones(4, 0.01); w.teams[0].homes.splice(100, 0, ...homes(8, { out: 0.01 }));
    const late = runRound(w, { ...V, flat: 0.1 }, "engine"), sure = runRound(w, V, "engine"); assert.ok(late.neverBack > sure.neverBack, `${late.neverBack} and ${sure.neverBack}`);
    const two = world(team(0), team(1, { homes: homes(96) })), seen = (visits, flat) => ({ days: [{ visits, workers: 4, flat }], outs: [], short: false, silent: false }); assert.deepEqual(makePlan(two, V, [seen(24, 2), seen(48, 0)], 3).workers, [4, 4]);
    assert.deepEqual(makePlan(two, V, [seen(24, 0), seen(48, 0)], 3).workers, [5, 3]); // really slow: 168 left, 36 each in three days
  },

  "every drawn value is inside its range, and a fixed one stays fixed"({ drawValues }) {
    for (const s of SEEDS) { const v = drawValues(s, { phone: 0.33 }); assert.equal(v.phone, 0.33); assert.ok(v.distance >= 1 && v.distance <= 10 && v.sms >= 0.2 && v.sms <= 0.9); for (const k of ["short", "stops", "paper", "read"]) assert.ok(Number.isInteger(v[k])); }
    assert.ok(new Set(SEEDS.map((s) => drawValues(s).distance)).size === SEEDS.length);
  },
  "each reading delay and the plan without the rule are the same as when run on their own"({ manyRounds, summary }) {
    const n = 12, s = summary(manyRounds(n, {}, { more: true })), alone = (fixed, options) => summary(manyRounds(n, fixed, options)).ours;
    for (const { read, treated } of s.delays) assert.deepEqual(treated, alone({ read }).treated);
    const other = alone({}, { rules: { newFirst: false } }); assert.deepEqual(s.plain.treated, other.treated); assert.deepEqual(s.plain.neverBack, other.neverBack); assert.deepEqual(s.ours, alone({}));
  },
  "the round in close-up is one from the middle, not the best"({ roundToShow, manyRounds, quantile }) {
    const r = roundToShow(30, USED), pool = manyRounds(30, { ...USED, short: 1 }).filter((x) => x.engine.toKnow < x.hcm.toKnow), gains = pool.map((x) => x.engine.treated - x.hcm.treated), mine = pool.find((x) => x.seed === r.seed);
    assert.ok(r.sooner && mine); const off = Math.abs(mine.engine.treated - mine.hcm.treated - quantile(gains, 0.5)); assert.ok(gains.every((g) => Math.abs(g - quantile(gains, 0.5)) >= off)); assert.equal(roundToShow(10, { ...USED, sms: 0 }).sooner, false);
  },
  "by hand, four days: helpers first go where nobody has been, not to second visits"({ makePlan }) {
    // After day 1: team 0 has 96 new families left and 60 that were out, team 1 has 180 new ones left. One person makes 36 visits in the three days left.
    const w = world(team(0, { homes: homes(144) }), team(1, { homes: homes(228) })), day = { visits: 48, workers: 4, flat: 0 }, seen = [{ days: [day], outs: homes(60), short: false, silent: false }, { days: [day], outs: [], short: false, silent: false }];
    assert.deepEqual(makePlan(w, V, seen, 3).workers, [3, 5]); assert.deepEqual(makePlan(w, V, seen, 3, { newFirst: false }).workers, [4, 4]);
  },
  "by hand, four days: each evening says what was decided"({ runRound }) {
    const w = world(team(0, { shortFrom: 0, bag: 6 }), team(1, { stopsFrom: 0 })), e = (c) => runRound(w, V, c).evenings.map((x) => x.plan && [x.plan.refill, x.plan.ask]);
    assert.deepEqual(e("engine")[0], [[0], [1]]); assert.deepEqual(e("engine")[1], [[], []]); assert.equal(e("hcm")[0], null); assert.deepEqual(e("hcm")[1], [[0], [1]]); assert.deepEqual(e("paper"), [null, null, null]);
    const told = runRound(w, { ...V, word: 1 }, "engine").evenings[0]; assert.deepEqual(told, { heard: { refill: 1, ask: 1 }, plan: { refill: [], ask: [], moved: 0 } }); // what is already solved isn't planned again
  },
  "the summary takes all rounds, and better is always positive"({ summary, quantile, spread, manyRounds }) {
    assert.deepEqual([quantile([4, 1, 3, 2], 0.5), quantile([1, 2], 0), quantile([], 0.5)], [2.5, 1, null]); near(spread([0, 0, 0, 10]).mean, 2.5, "mean"); near(spread([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).high, 9, "8 of 10");
    const c = (treated, neverBack) => ({ treated, neverBack, toAct: null, lost: 0, toKnow: null }), s = summary([{ paper: c(1, 9), hcm: c(5, 7), engine: c(9, 4) }, { paper: c(1, 9), hcm: c(5, 7), engine: c(4, 8) }, { paper: c(1, 9), hcm: c(5, 7), engine: c(5, 7) }]);
    assert.deepEqual([s.ours.more, s.ours.same, s.ours.fewer], [1, 1, 1]); near(s.ours.treated.mean, 1, "ours"); near(s.ours.neverBack.mean, 2 / 3, "ours, never back"); near(s.phones.treated.mean, 4, "phones"); assert.equal(s.ours.toAct.middle, null);
    assert.equal(summary(manyRounds(15, { sms: 0, read: 0, yes: 1 })).ours.same, 15);
  },
};
