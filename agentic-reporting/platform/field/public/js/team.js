// One team on one day: the walk out, one visit after the other, an empty bag, the way back. The same rules in every case.
import { LEAVE, BACK } from "./world.js";

export const MESSAGE = 5; // minutes until a call or an SMS has reached the hub
export const fateOf = (home, v, second = false) => (second ? home.again < v.again : home.out < v.out) ? "out" : home.refuse < v.refuse ? "refused" : "treated";

/** When the hub learns of an empty bag, and how. With the engine an SMS may get out; where it doesn't, things go as today. */
function hubLearns(task, v, sms, empty, walk) {
  const phone = task.phones[0], works = !(phone.flat < v.flat && phone.at <= empty);
  if (works && sms && task.signal < v.sms) return { knows: empty + MESSAGE, how: "sms" };
  if (works && task.signal < v.phone) return { knows: empty + MESSAGE, how: "phone" };
  return { knows: empty + walk, how: "walked" };
}
export const hoursOf = (far, v) => { const walk = ((far * v.distance) / v.walk) * 60; return { walk, start: LEAVE + walk, stop: BACK - walk }; };

/** task: { far, signal, phones, workers, bag, late, stops: [{ home, second }] }. `late`: minutes the team starts later because helpers have to find their way. */
export function teamDay(task, v, { sms, spare }) {
  const { walk, start, stop } = hoursOf(task.far, v), km = task.far * v.distance, each = v.visit / task.workers;
  const r = { start, stop, workers: task.workers, visits: [], treated: 0, lost: 0, shortage: null };
  let now = start + (task.late ?? 0), bag = task.bag;
  for (const { home, second = false } of task.stops) {
    const fate = fateOf(home, v, second);
    if (fate === "treated" && bag === 0) {
      if (now >= stop) break;
      const s = { empty: now, ...hubLearns(task, v, sms, now, walk), sent: null, arrives: null }, decided = s.knows + v.decide;
      if (spare) {
        // Somebody can always walk to the hub and carry the medicine back: that is quicker where the hub is close.
        const rider = decided + v.ready + (km / v.ride) * 60, onFoot = Math.max(decided, s.empty + walk) + walk;
        s.by = rider <= onFoot ? "rider" : "foot"; s.sent = s.by === "rider" ? decided + v.ready : onFoot - walk; s.arrives = Math.min(rider, onFoot);
      }
      const until = Math.min(s.arrives ?? stop, stop);
      r.lost = ((until - now) * task.workers) / 60; r.shortage = s;
      if (until >= stop) break;
      now = until; bag = Infinity;
    }
    if (now + each > stop) break;
    now += each;
    if (fate === "treated") { bag--; r.treated++; }
    const worker = r.visits.length % task.workers;
    r.visits.push({ at: now, fate, second, home, flat: task.phones[worker % task.phones.length].flat < v.flat });
  }
  return r;
}
