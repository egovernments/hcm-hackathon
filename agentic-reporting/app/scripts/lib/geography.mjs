// Invented places, the campaign calendar, and the planted stories (as plain settings per community and cycle).
// Names come from made-up syllables and coordinates from a random scatter: neither is a real place.
export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const R = rng(20260901);
const between = (lo, hi) => lo + (hi - lo) * R();
const int = (lo, hi) => Math.floor(between(lo, hi + 1));
const pick = (a) => a[Math.floor(R() * a.length)];
const pad = (n, w) => String(n).padStart(w, "0");

const START = ["Bel", "Dov", "Fen", "Gal", "Hab", "Jor", "Kel", "Lum", "Mav", "Nor", "Oru", "Pel", "Quo", "Rav", "Sel", "Tov", "Umb", "Vel", "Wex", "Yar", "Zem", "Bru", "Dre", "Fli", "Gri", "Kra", "Plu", "Tri"];
const MID = ["a", "e", "i", "o", "u", "ara", "eri", "imo", "olu", "una", "avi", "ebo"];
const END = ["nda", "mbo", "lla", "ri", "sho", "tte", "vek", "zu", "dor", "mi", "ka", "pim", "gale", "wen", "rno", "xa"];
// Skip results that spell a place we know to be real.
const REAL = new Set(["Bella", "Galla", "Norri", "Kelila", "Yari", "Yaka", "Velika", "Pella", "Selma", "Kelo"]);
const used = new Set();
function name() {
  for (;;) { const n = pick(START) + pick(MID) + pick(END); if (!used.has(n) && !REAL.has(n)) { used.add(n); return n; } }
}

export const NOW = Date.UTC(2026, 8, 1);
export const TENANT = "ng.state";
const DAY = 86400e3;
export const COUNTRY = "Tamberra";

export const campaigns = [
  { id: "SMC-2026", name: "SMC 2026", type: "SMC", beneficiarytype: "INDIVIDUAL", days: 5 },
  { id: "ITN-2026", name: "Bed nets 2026", type: "ITN", beneficiarytype: "HOUSEHOLD", days: 10 },
];
export const cycles = [
  { id: "SMC-2026-C1", campaignid: "SMC-2026", number: 1, name: "Cycle 1", start: Date.UTC(2026, 6, 2), days: 5 },
  { id: "SMC-2026-C2", campaignid: "SMC-2026", number: 2, name: "Cycle 2", start: Date.UTC(2026, 6, 30), days: 5 },
  { id: "SMC-2026-C3", campaignid: "SMC-2026", number: 3, name: "Cycle 3", start: Date.UTC(2026, 7, 27), days: 5 },
  { id: "ITN-2026-C1", campaignid: "ITN-2026", number: 1, name: "Single round", start: Date.UTC(2026, 7, 22), days: 10 },
];
export const days = cycles.flatMap((c) => Array.from({ length: c.days }, (_, i) => ({
  id: `${c.id}-D${pad(i + 1, 2)}`, cycleid: c.id, campaignid: c.campaignid, number: i + 1, name: `Day ${pad(i + 1, 2)}`,
  date: new Date(c.start + i * DAY).toISOString().slice(0, 10), elapsed: c.start + i * DAY < NOW })));
export const products = [
  { id: "PVAR-SPAQ-3-11", name: "SPAQ 1 (3-11 months)", unit: "blister", campaignid: "SMC-2026" },
  { id: "PVAR-SPAQ-12-59", name: "SPAQ 2 (12-59 months)", unit: "blister", campaignid: "SMC-2026" },
  { id: "PVAR-ITN", name: "Bed net", unit: "net", campaignid: "ITN-2026" },
];

const layout = [
  { campaign: "SMC-2026", lat: 11.9, lon: 6.6, lgas: 6 },
  { campaign: "SMC-2026", lat: 11.3, lon: 8.9, lgas: 4 },
  { campaign: "ITN-2026", lat: 9.4, lon: 7.7, lgas: 5 },
];
export const places = [], facilities = [], communities = [];
const place = (level, code, p) => places.push({ code, level, country: COUNTRY, state: null, lga: null, ward: null, facility: null, community: null, latitude: null, longitude: null, ...p });
let nf = 0, nc = 0, nt = 0;
layout.forEach((s, si) => {
  const state = name(), sc = `ST${si + 1}`;
  place("State", sc, { state, campaignid: s.campaign, latitude: s.lat, longitude: s.lon });
  for (let l = 0; l < s.lgas; l++) {
    const lga = name(), lc = `${sc}_LGA${l + 1}`;
    // LGAs sit round the state's centre; wards round the LGA's; and so on down.
    const ang = (l / s.lgas) * 2 * Math.PI + between(-0.2, 0.2), rad = between(0.45, 0.75);
    const llat = s.lat + rad * Math.sin(ang), llon = s.lon + rad * Math.cos(ang);
    place("LGA", lc, { state, lga, campaignid: s.campaign, latitude: llat, longitude: llon });
    for (let w = 0; w < 4; w++) {
      const ward = name(), wc = `${lc}_W${w + 1}`, wa = (w / 4) * 2 * Math.PI + between(-0.4, 0.4);
      const wlat = llat + 0.13 * Math.sin(wa), wlon = llon + 0.13 * Math.cos(wa);
      place("Ward", wc, { state, lga, ward, campaignid: s.campaign, latitude: wlat, longitude: wlon });
      const nfac = s.campaign === "SMC-2026" ? int(2, 3) : 2;
      for (let f = 0; f < nfac; f++) {
        nf++;
        const facility = `${name()} ${pick(["Health Post", "Clinic", "Primary Health Centre"])}`, fc = `FAC-${pad(nf, 3)}`;
        const flat = wlat + between(-0.05, 0.05), flon = wlon + between(-0.05, 0.05);
        const base = { state, lga, ward, facility, campaignid: s.campaign };
        place("Health facility", fc, { ...base, latitude: flat, longitude: flon });
        const fac = { id: fc, name: facility, campaignid: s.campaign, statecode: sc, lgacode: lc, wardcode: wc, latitude: flat, longitude: flon,
          pvisit: between(0.955, 0.995), pother: 0.012 + 0.09 * R() ** 1.5, prefuse: between(0.006, 0.026) };
        facilities.push(fac);
        const n = int(3, 5); let team = null;
        for (let c = 0; c < n; c++) {
          nc++;
          if (c === 0 || c === 2) team = `TEAM-${pad(++nt, 3)}`;
          const cc = `${fc}_C${c + 1}`, community = name(), clat = flat + between(-0.022, 0.022), clon = flon + between(-0.022, 0.022);
          place("Community", cc, { ...base, community, latitude: clat, longitude: clon });
          communities.push({ code: cc, facilityid: fc, wardcode: wc, lgacode: lc, statecode: sc, campaignid: s.campaign, latitude: clat, longitude: clon,
            distributor: `CDD-${pad(nc, 4)}`, team, daily: s.campaign === "SMC-2026" ? int(19, 33) : int(11, 19), ratio: between(0.99, 1.04), pnever: between(0.015, 0.04) });
        }
      }
    }
  }
});

// ---- Planted stories. The demo depends on these: see docs/data/DEFINITIONS.md and check-stories.mjs. ----
const smc = facilities.filter((f) => f.campaignid === "SMC-2026"), itn = facilities.filter((f) => f.campaignid === "ITN-2026");
const lgaOf = (st, n) => `ST${st}_LGA${n}`;
const size = (f) => communities.filter((c) => c.facilityid === f.id).length;
// One facility per story, each from a different LGA so the stories don't mix.
const facIn = (list, lga, min = 4) => { const f = list.find((x) => x.lgacode === lga && size(x) >= min); if (!f) throw new Error(`no facility of ${min}+ communities in ${lga}`); return f; };
const behind = lgaOf(1, 2), refusalWard = `${lgaOf(1, 4)}_W2`;
const f = {
  stockout: facIn(smc, lgaOf(1, 1)), team: facIn(smc, lgaOf(1, 3)), over: facIn(smc, lgaOf(1, 5)), duplicates: facIn(smc, lgaOf(1, 6)),
  silent: facIn(smc, lgaOf(2, 1)), lowactivity: facIn(smc, lgaOf(2, 2)), notarget: facIn(smc, lgaOf(2, 3)), nocodes: facIn(itn, lgaOf(3, 1)), reconcile: facIn(itn, lgaOf(3, 3)),
};
const stoppedTeam = communities.find((c) => c.facilityid === f.team.id).team;
f.duplicates.pvisit = 0.94; f.duplicates.pother = 0.12;
for (const c of communities) if (c.facilityid === f.over.id) c.ratio *= 1.5;
for (const c of communities) if (c.lgacode === behind) c.pnever = 0.3;
// Two lone distributors, in facilities with five communities, that never synced in cycle 3.
const neverFirst = communities.filter((c) => c.lgacode === lgaOf(2, 4) && c.code.endsWith("_C5")).slice(0, 2).map((c) => c.distributor);


// Procedure checks: one team each, in facilities without another story, and the innocent lookalikes beside them.
const free = (list, lga) => { const x = list.find((q) => q.lgacode === lga && !Object.values(f).includes(q) && q.wardcode !== refusalWard); if (!x) throw new Error(`no free facility in ${lga}`); return communities.find((c) => c.facilityid === x.id).team; };
const modes = { rushed: free(smc, lgaOf(1, 3)), batch: free(smc, lgaOf(1, 5)), common: free(itn, lgaOf(3, 2)), gpsoff: free(smc, lgaOf(1, 6)), afterhours: free(smc, lgaOf(2, 2)) };

// Each community is two halves with a distributor each, so that a distributor has about 65 records in a cycle, as in real reports.
// Done last, with its own names, so no other name or code depends on it.
for (const c of [...communities]) {
  const code = c.code.replace(/_C(\d)$/, (_, n) => `_C${Number(n) + 5}`), community = name(), half = Math.floor(c.daily / 2);
  const latitude = c.latitude + between(-0.012, 0.012), longitude = c.longitude + between(-0.012, 0.012);
  place("Community", code, { ...Object.fromEntries(Object.entries(places.find((p) => p.code === c.code)).filter(([k]) => ["state", "lga", "ward", "facility", "campaignid"].includes(k))), community, latitude, longitude });
  communities.push({ ...c, code, distributor: `CDD-${pad(++nc, 4)}`, daily: half, latitude, longitude });
  c.daily -= half;
}
const never = neverFirst;
// Nomadic communities: their households camp together, and the whole camp is elsewhere in the next cycle.
const special = new Set(Object.values(modes)), storyFacilities = new Set(Object.values(f).map((x) => x.id));
const plain = communities.filter((c) => c.campaignid === "SMC-2026" && !special.has(c.team) && !storyFacilities.has(c.facilityid) && c.lgacode !== behind && c.wardcode !== refusalWard && !never.includes(c.distributor));
for (const c of communities) { c.nomadic = false; c.bigfamily = false; }
for (let i = 5; i < plain.length; i += 60) plain[i].nomadic = true;
for (let i = 20; i < plain.length; i += 90) plain[i].bigfamily = true;
const lateSync = plain[33];
export const settings = communities.flatMap((c) => cycles.filter((y) => y.campaignid === c.campaignid).map((y) => {
  const fac = facilities.find((x) => x.id === c.facilityid), c3 = y.id === "SMC-2026-C3";
  const lowSync = R() < 0.03;
  let stop = 99; // the first day with no sync at all
  if (c3 && c.team === stoppedTeam) stop = 3;
  if (c3 && (c.facilityid === f.silent.id || never.includes(c.distributor))) stop = 1;
  return {
    localitycode: c.code, cycleid: y.id, target: c.facilityid === f.notarget.id ? null : c.daily * y.days,
    pvisit: c.lgacode === behind ? [0, 0.93, 0.78, 0.6][y.number] : c3 && c.facilityid === f.lowactivity.id ? 0.008 : fac.pvisit,
    prefuse: c.wardcode === refusalWard ? [0, 0.12, 0.3, 0.38][y.number] : fac.prefuse,
    pother: fac.pother, outday: c3 && c.facilityid === f.stockout.id ? 3 : 99,
    psync: stop < 99 ? 1 : lowSync ? 0.4 : 0.92, stopday: stop, story: stop < 99, onlylast: c3 && c.distributor === lateSync.distributor,
    mode: (c3 || y.id === "ITN-2026-C1") ? (Object.entries(modes).find(([, t]) => t === c.team)?.[0] ?? "normal") : "normal",
    dupday: y.id === "SMC-2026-C2" && c.facilityid === f.duplicates.id ? 4 : 0,
    pmanual: c.facilityid === f.nocodes.id ? 0.62 : 0.06, pnocode: c.facilityid === f.nocodes.id ? 0.18 : 0.02,
  };
}));
const nameOf = (code) => { const p = places.find((x) => x.code === code); return p.community ?? p.facility ?? p.ward ?? p.lga ?? p.state; };
export const stories = {
  behind: { lga: nameOf(behind) }, refusal: { ward: nameOf(refusalWard) },
  ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, { facility: v.name, facilityid: v.id }])),
  neverSynced: { distributors: never },
};
stories.team.team = stoppedTeam;
stories.procedure = modes;
stories.lookalikes = { nomadicCamps: plain.filter((c) => c.nomadic).map((c) => c.distributor), bigFamilies: plain.filter((c) => c.bigfamily).map((c) => c.distributor), syncedLate: lateSync.distributor };
