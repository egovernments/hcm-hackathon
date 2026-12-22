// A made-up earlier campaign, "Bed nets 2025", in the same communities as Bed nets 2026: coverage only, one row per community and day, in a
// table of its own that no existing figure reads. Coverage is defined as in 2026: nets given / target nets, facilities with a target only.
// Two districts differ on purpose: Quoirno had a smaller target; Tovaranda was planned for 8 days and not 10, with fewer field users.
// The day's target is the whole target / the planned days, as in 2026. A field user who covers two communities counts in the first.
import { rng } from "./geography.mjs";
export const PAST = "Bed nets 2025";
const START = "2025-08-23", LESS = { Quoirno: 0.88 }, DAYS = { Tovaranda: 8 };
// Share of the target reached at the end, and how quickly it started (over 1: faster at first).
const RESULT = { Dreador: [0.905, 0.86], Pluaka: [0.972, 1.08], Quoirno: [0.985, 1.02], Tovaranda: [0.88, 0.95], Yarerisho: [0.915, 1.1] };
const pad = (n) => String(n).padStart(2, "0"), date = (d) => new Date(Date.parse(START) + (d - 1) * 864e5).toISOString().slice(0, 10);
/** Splits a whole number over parts by weight, so that they add up to it exactly. */
const spread = (whole, weights) => { const sum = weights.reduce((a, b) => a + b, 0); let left = whole, w = sum; return weights.map((x) => { const n = w > 0 ? Math.round((left * x) / w) : 0; left -= n; w -= x; return n; }); };
export async function addPast(db) {
  const places = await db.rows("SELECT localitycode, tenantid, country, state, lga, ward, facility, community, sum(target_nets)::INTEGER AS target FROM fact_performance WHERE campaign = 'Bed nets 2026' AND has_target GROUP BY ALL ORDER BY localitycode");
  const out = [];
  places.forEach((p, i) => {
    const r = rng(20250823 + i * 7919), n = DAYS[p.lga] ?? 10, [end, pace] = RESULT[p.lga], whole = Math.round(p.target * (LESS[p.lga] ?? 1)), targets = Array(n).fill(whole / n), users = p.lga === "Tovaranda" && i % 4 === 3 ? 0 : 1;
    const done = Math.round(whole * Math.min(1.04, Math.max(0.6, end + (r() - 0.5) * 0.12))), nets = spread(done, targets.map((_, d) => (1 + (pace - 1) * (1 - (2 * d) / (n - 1))) * (0.85 + r() * 0.3)));
    let sofar = 0;
    targets.forEach((t, d) => { sofar += nets[d]; out.push({ id: `PAST-2025-${p.localitycode}-${pad(d + 1)}`, tenantid: p.tenantid, past_campaign: PAST, campaign_type: "ITN", date: date(d + 1), daynumber: d + 1, campaign_day: `Day ${pad(d + 1)}`, planned_days: n, field_users_planned: users, country: p.country, state: p.state, lga: p.lga, ward: p.ward, facility: p.facility, community: p.community, community_campaign: `${p.localitycode}-2025`, target_nets: t, nets: nets[d], target_nets_whole: whole, nets_to_date: sofar, made_up: true }); });
  });
  return out;
}
