// A round of several days, in three cases that share everything except when somebody learns something and acts on it.
import { chance, KIND } from "./world.js";
import { hoursOf, teamDay } from "./team.js";
import { makePlan } from "./plan.js";

export const CASES = {
  paper: { sms: false, lag: (v) => v.paper + v.read, flat: false },
  hcm: { sms: false, lag: (v) => v.read, flat: true },
  engine: { sms: true, lag: () => 0, flat: true, asks: true }, // each evening a person has to say yes; without it yesterday's plan stays
};

/** What the records show on the evening of day `e`. A flat phone's records come a day later. */
function look(state, e, lag, flatLate) {
  return state.map((t) => {
    const known = (day) => day + lag <= e, late = (day) => flatLate && day + lag + 1 > e, outs = [];
    const days = t.days.map((d, day) => {
      if (!known(day)) return null;
      if (!d) return { visits: 0, workers: 0, flat: 0 };
      const missing = late(day) ? Math.min(d.workers, new Set(d.visits.flatMap((x, i) => (x.flat ? [i % d.workers] : []))).size) : 0;
      const there = d.visits.filter((x) => !(x.flat && late(day)));
      for (const x of there) if (x.fate === "out" && !x.second) outs.push(x.home);
      return { visits: there.filter((x) => !x.second).length, workers: d.workers, flat: missing };
    });
    return { days, outs, short: t.days.some((d, day) => known(day) && d?.shortage), silent: t.days.some((d, day) => known(day) && d === null) };
  });
}

export function runRound(world, v, name, rules = {}) {
  const how = CASES[name], lag = how.lag(v), state = world.teams.map(() => ({ days: [], next: 0, out: [], back: new Set(), refilled: false, asked: false }));
  let plan = null; const evenings = []; const problems = new Map(), solved = (key, day) => { const p = problems.get(key); if (p && p.solved === null) p.solved = day; };
  for (let day = 0; day < world.days; day++) {
    const spare = world.spare[day] < v.spare;
    for (const [i, t] of world.teams.entries()) {
      const s = state[i];
      if (day >= t.stopsFrom && !s.asked) { if (!problems.has(`stops:${i}`)) problems.set(`stops:${i}`, { from: day, solved: null }); s.days.push(null); continue; }
      const low = day >= t.shortFrom && !s.refilled, workers = plan?.workers[i] ?? t.workers, helpers = plan?.helpers[i] ?? 0, stops = [], { start, stop } = hoursOf(t.far, v);
      const most = 1 + Math.max(0, ((stop - start) * workers) / v.visit);
      for (let n = s.next; n < t.homes.length && stops.length < most; n++) stops.push({ home: t.homes[n] }); // no more than a day has room for
      if (stops.length < most) for (const home of s.out) if (s.back.has(home) || t.self < v.self) stops.push({ home, second: true }); // new homes first: a second visit costs as much time as a new one
      const r = teamDay({ far: t.far, signal: t.signal, phones: t.phones[day], workers, bag: low ? t.bag : Infinity, late: (helpers * v.settle) / workers, stops }, v, { sms: how.sms, spare });
      if (r.shortage && !problems.has(`short:${i}`)) problems.set(`short:${i}`, { from: day, solved: null });
      let gone = null; for (const x of r.visits) if (x.second) (gone ??= new Set()).add(x.home); else { s.next++; if (x.fate === "out") s.out.push(x.home); }
      if (gone) s.out = s.out.filter((h) => !gone.has(h)); s.days.push(r);
    }
    if (day + 1 === world.days) break;
    // The evening. Some problems are heard of and solved without any records, equally in every case.
    const tomorrow = day + 1, medicine = world.spare[tomorrow] < v.spare;
    const refill = (i) => { if (medicine && !state[i].refilled) { state[i].refilled = true; solved(`short:${i}`, tomorrow); } }, ask = (i) => { if (!state[i].asked) { state[i].asked = true; solved(`stops:${i}`, tomorrow); } };
    for (const [i, t] of world.teams.entries()) if (chance(world.seed, KIND.word, t.id, day) < v.word) { const d = state[i].days[day]; if (d === null) ask(i); else if (d.shortage) refill(i); }
    const heard = { refill: state.filter((s, i) => problems.get(`short:${i}`)?.solved === tomorrow).length, ask: state.filter((s, i) => problems.get(`stops:${i}`)?.solved === tomorrow).length };
    if (day - lag < 0 || (how.asks && chance(world.seed, KIND.yes, day) >= v.yes)) { evenings.push({ heard, plan: null }); continue; } // nobody has read anything, or nobody said yes
    plan = makePlan(world, v, look(state, day, lag, how.flat), world.days - tomorrow, rules);
    plan.workers.forEach((n, i) => { if (n < world.teams[i].workers && day >= world.teams[i].stopsFrom) ask(i); }); // whoever fetches helpers from a silent team finds out
    evenings.push({ heard, plan: { refill: plan.refill.filter((i) => medicine && !state[i].refilled), ask: plan.ask.filter((i) => !state[i].asked), moved: plan.helpers.reduce((a, b) => a + b, 0) } });
    plan.refill.forEach(refill); plan.ask.forEach(ask); for (const [i, homes] of plan.back) for (const h of homes) state[i].back.add(h);
  }
  const all = state.flatMap((s) => s.days.filter(Boolean)), sum = (f) => all.reduce((n, d) => n + f(d), 0), first = state.map((s) => s.days[0]).filter((d) => d?.shortage), list = [...problems.values()];
  return {
    state, evenings, treated: sum((d) => d.treated), visits: sum((d) => d.visits.length), lost: sum((d) => d.lost),
    neverBack: state.reduce((n, s) => n + s.out.length, 0), // families who were out and never got a second visit
    problems: list.length, unsolved: list.filter((p) => p.solved === null).length,
    toAct: list.length ? list.reduce((n, p) => n + (p.solved ?? world.days) - p.from, 0) / list.length : null, // days; one that is never solved counts until the round ends
    toKnow: first.length ? first.reduce((n, d) => n + d.shortage.knows - d.shortage.empty, 0) / first.length : null, // minutes, on the first day
  };
}
