// Lets stock.mjs and past.mjs run on a tiny, fixed geography and with chosen "random" numbers, so that their results can be worked out by hand.
import { registerHooks } from "node:module";
export const chance = { next: 0.5 }; // what every draw gives until a test changes it
const days = (cycleid, campaignid, dates) => dates.map((date, i) => ({ id: `${cycleid}-D${i + 1}`, cycleid, campaignid, number: i + 1, date, elapsed: true }));
const nets = ["G1", "G2", "G3", "G4", "G5", "G6"], fac = (id, campaignid) => ({ id, campaignid, lgacode: campaignid.startsWith("ITN") ? "ST2_L1" : "ST1_L1" });
globalThis.tinyGeography = {
  rng: () => () => chance.next,
  cycles: [{ id: "SMC-2026-C1", campaignid: "SMC-2026" }, { id: "SMC-2026-C3", campaignid: "SMC-2026" }, { id: "ITN-2026-C1", campaignid: "ITN-2026" }],
  days: [...days("SMC-2026-C1", "SMC-2026", ["2026-07-02", "2026-07-03"]), ...days("SMC-2026-C3", "SMC-2026", ["2026-08-27", "2026-08-28", "2026-08-29"]), ...days("ITN-2026-C1", "ITN-2026", ["2026-08-28", "2026-08-29"])],
  products: [{ id: "PVAR-SPAQ-12-59", campaignid: "SMC-2026" }, { id: "PVAR-ITN", campaignid: "ITN-2026" }],
  facilities: [...["F1", "F2", "F3"].map((f) => fac(f, "SMC-2026")), ...nets.map((f) => fac(f, "ITN-2026"))],
  communities: [{ code: "A", facilityid: "F1", distributor: "CDD-A" }, { code: "B", facilityid: "F2", distributor: "CDD-B" }, { code: "N", facilityid: "G1", distributor: "CDD-N" }],
  places: [{ code: "ST1", state: "State 1" }, { code: "ST2", state: "State 2" }, { code: "ST1_L1", state: "State 1", lga: "Hill" }, { code: "ST2_L1", state: "State 2", lga: "Plain" }, ...["F1", "F2", "F3", ...nets].map((f) => ({ code: f, facility: f }))],
  stories: { stockout: { facilityid: "F2" }, reconcile: { facilityid: "F3" } }, campaigns: [],
};
const source = Object.keys(globalThis.tinyGeography).map((k) => `export const ${k} = globalThis.tinyGeography.${k};`).join("\n");
registerHooks({ resolve: (name, from, next) => (name === "./geography.mjs" ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true } : next(name, from)) });
