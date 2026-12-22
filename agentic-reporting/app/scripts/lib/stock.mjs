// Moves stock down the chain so that it covers what the field used: national -> state warehouse -> LGA store -> facility ->
// distributor -> household, with returns and losses. Everything balances except where a story says it doesn't.
import { rng, campaigns, cycles, days, products, places, facilities, communities, stories } from "./geography.mjs";

const LEVEL = { state: "1 State warehouse", lga: "2 LGA store", facility: "3 Health facility", cdd: "4 Distributor" };
export const LEGS = ["1 National to state warehouse", "2 State warehouse to LGA store", "3 LGA store to facility", "4 Facility to distributor", "5 Distributor to household", "6 Distributor back to facility"];
const shift = (iso, n) => new Date(Date.parse(iso) + n * 86400e3).toISOString().slice(0, 10);

/** used: field truth per community, day and product. recorded: the same as the server knows it, from synced visits. */
export function simulate(used, recorded) {
  const R = rng(77), key = (...a) => a.join("|");
  const U = new Map(used.map((u) => [key(u.localitycode, u.dayid, u.product), u.used]));
  const K = new Map(recorded.map((u) => [key(u.localitycode, u.dayid, u.product), u.used]));
  const placeName = Object.fromEntries(places.map((p) => [p.code, p.community ?? p.facility ?? p.ward ?? p.lga ?? p.state]));
  const label = (level, code) => level === "cdd" ? communities.find((c) => c.code === code).distributor : level === "lga" ? `${placeName[code]} LGA store` : level === "state" ? `${placeName[code]} state warehouse` : placeName[code];
  const movement = [], daily = new Map(), balance = new Map(); let wb = 0;
  const zero = () => ({ received: 0, returned_in: 0, issued: 0, used: 0, returned_out: 0, lost: 0 });
  const prior = new Map(); // what was counted at the end of the cycle before
  const book = (level, node, product, cycleid, date, f) => {
    const dk = key(node, product, date), bk = key(node, product, cycleid);
    if (!daily.has(dk)) daily.set(dk, { node, nodename: label(level, node), level: LEVEL[level], product, cycleid, date, ...zero() });
    if (!balance.has(bk)) balance.set(bk, { node, nodename: label(level, node), level: LEVEL[level], product, cycleid, opening: prior.get(key(node, product)) ?? 0, ...zero() });
    for (const [k, v] of Object.entries(f)) { daily.get(dk)[k] += v; balance.get(bk)[k] += v; }
  };
  const move = (leg, product, cycleid, date, from, to, sent, { loss = 0, late = false } = {}) => {
    if (sent <= 0) return 0;
    const intransit = late ? sent : 0, received = late ? 0 : sent - loss;
    movement.push({ id: `WB-${String(++wb).padStart(6, "0")}`, waybill: `WB-${String(wb).padStart(6, "0")}`, leg: LEGS[leg - 1], product, cycleid, date, fromcode: from[1], fromnode: from[0] ? label(from[0], from[1]) : from[1], tocode: to[1], tonode: to[0] ? label(to[0], to[1]) : to[1], placecode: to[0] ? to[1] : from[1], sent, received, lost: late ? 0 : loss, intransit });
    if (from[0]) book(from[0], from[1], product, cycleid, date, leg === 6 ? { returned_out: sent } : leg === 5 ? { used: sent } : { issued: sent });
    // The receiver books what arrived; what was lost on the road stays on the waybill.
    if (to[0] && !late) book(to[0], to[1], product, cycleid, date, leg === 6 ? { returned_in: received } : { received });
    return received;
  };
  const roadLoss = (n) => (R() < 0.1 ? Math.ceil(n * 0.01) : 0);

  for (const y of cycles) for (const pr of products.filter((p) => p.campaignid === y.campaignid)) {
    const itn = y.campaignid.startsWith("ITN"), ds = days.filter((d) => d.cycleid === y.id && d.elapsed), first = ds[0].date;
    const facs = facilities.filter((f) => f.campaignid === y.campaignid), lgaNeed = new Map(), plans = [];
    for (const f of facs) {
      const out = y.id === "SMC-2026-C3" && f.id === stories.stockout.facilityid && pr.id === "PVAR-SPAQ-12-59";
      const plan = []; let need = 0, back = 0;
      for (const d of ds) for (const c of communities.filter((c) => c.facilityid === f.id)) {
        const u = U.get(key(c.code, d.id, pr.id)) ?? 0; if (!u) continue;
        const spare = out && d.number >= 2 ? 0 : Math.ceil(u * R() * 0.12), lost = spare && R() < 0.02 ? 1 : 0;
        plan.push({ d, c, issue: u + spare, ret: spare - lost, lost, used: K.get(key(c.code, d.id, pr.id)) ?? 0 });
        need += u + spare; back += spare - lost;
      }
      const opening = prior.get(key(f.id, pr.id)) ?? 0;
      // The stock-out facility gets just what its first two days use, however much more it needed.
      const supply = Math.max(0, (out ? need - back : Math.ceil(need * (itn ? 1.08 : 1.15)) + 20) - opening);
      plans.push({ f, plan, supply, loss: out ? 0 : roadLoss(supply) });
      lgaNeed.set(f.lgacode, (lgaNeed.get(f.lgacode) ?? 0) + supply * (itn ? 1.11 : 1));
    }
    // Down to the LGA stores and the state warehouses, with 5% to spare at each
    const stateNeed = new Map(), lgaSupply = new Map();
    for (const [l, n] of lgaNeed) {
      const s = Math.max(0, Math.ceil(n * 1.05) - (prior.get(key(l, pr.id)) ?? 0)), st = l.split("_")[0];
      lgaSupply.set(l, s); stateNeed.set(st, (stateNeed.get(st) ?? 0) + s);
    }
    for (const [st, n] of stateNeed) move(1, pr.id, y.id, shift(first, -20), [null, "National store"], ["state", st], Math.max(0, Math.ceil(n * 1.05) - (prior.get(key(st, pr.id)) ?? 0)));
    for (const [l, s] of lgaSupply) move(2, pr.id, y.id, shift(first, -12), ["state", l.split("_")[0]], ["lga", l], s, { loss: roadLoss(s) });
    plans.forEach(({ f, plan, supply, loss }, i) => {
      move(3, pr.id, y.id, shift(first, -5), ["lga", f.lgacode], ["facility", f.id], supply, { loss });
      // Bed nets: a small top-up near the end; every eighth one was never confirmed as received.
      if (itn) move(3, pr.id, y.id, "2026-08-29", ["lga", f.lgacode], ["facility", f.id], Math.floor(supply * 0.1), { late: i % 8 === 5 });
      for (const p of plan) {
        const cdd = ["cdd", p.c.code], fac = ["facility", f.id];
        move(4, pr.id, y.id, p.d.date, fac, cdd, p.issue);
        move(5, pr.id, y.id, p.d.date, cdd, [null, "Households"], p.used);
        move(6, pr.id, y.id, p.d.date, cdd, fac, p.ret);
        if (p.lost) book("cdd", p.c.code, pr.id, y.id, p.d.date, { lost: p.lost });
      }
    });
    // Count at the end of the cycle
    for (const b of balance.values()) if (b.cycleid === y.id && b.product === pr.id) {
      b.expected = b.opening + b.received + b.returned_in - b.issued - b.used - b.returned_out - b.lost;
      const cdd = b.level === LEVEL.cdd, slip = !cdd && b.expected > 50 && R() < 0.06 ? Math.round(b.expected * 0.01) : 0;
      b.counted = cdd ? 0 : b.node === stories.reconcile.facilityid ? Math.round(b.expected * 0.3) : b.expected - slip;
      if (b.expected < 0) throw new Error(`negative stock at ${b.nodename} ${b.product} ${b.cycleid}: ${b.expected}`);
      prior.set(key(b.node, b.product), b.counted);
    }
  }
  // Closing balance per day: the cycle's opening plus every movement up to and including that day
  const run = new Map();
  const rows = [...daily.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const d of rows) {
    const k = key(d.node, d.product, d.cycleid), was = run.get(k) ?? balance.get(k).opening;
    d.closing = was + d.received + d.returned_in - d.issued - d.used - d.returned_out - d.lost;
    run.set(k, d.closing);
  }
  // A facility with no movement on a campaign day still has a balance that day: this is how a stock-out keeps showing.
  for (const b of balance.values()) if (b.level === LEVEL.facility) {
    let last = b.opening;
    for (const r of rows.filter((r) => r.node === b.node && r.product === b.product && r.cycleid === b.cycleid && r.date < days.find((d) => d.cycleid === b.cycleid).date)) last = r.closing;
    for (const d of days.filter((d) => d.cycleid === b.cycleid && d.elapsed)) {
      const have = daily.get(key(b.node, b.product, d.date));
      if (have) last = have.closing; else rows.push({ node: b.node, nodename: b.nodename, level: b.level, product: b.product, cycleid: b.cycleid, date: d.date, ...zero(), closing: last });
    }
  }
  return { movement, daily: rows, balance: [...balance.values()] };
}
