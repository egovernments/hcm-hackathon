import { readFileSync } from "node:fs";
import { config, hcmConfigured } from "../lib/config.js";
import { addDays, dayInZone } from "../lib/dates.js";
import { applyHcm, fetchHcm } from "../lib/hcm.js";
import { openStore } from "../lib/store.js";

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));

/** Fills an empty calendar. Districts and HCM campaigns come from live HCM when it is configured. */
export const seed = async (store, { live = false, today }) => {
  const options = { timeZone: config.timeZone, districtLevel: config.hcm.districtLevel, exclude: config.hcm.exclude };
  if (live) applyHcm(store, await fetchHcm(), options);
  else {
    const sample = read("./hcm-sample.json");
    const campaigns = sample.campaigns.map(({ startInDays, days, slots, ...c }) => ({
      ...c, startDate: Date.parse(addDays(today, startInDays)), endDate: Date.parse(addDays(today, startInDays + days - 1)) + 12 * 3600000,
      boundaries: slots === "all" ? [{ code: "DEMO", type: "State", includeAllChildren: true }] : slots.map((n) => ({ code: sample.districts[n - 1].code, type: config.hcm.districtLevel })),
    }));
    applyHcm(store, { districts: sample.districts.map((d) => ({ ...d, within: ["DEMO"] })), campaigns }, options);
  }
  const districts = store.districts();
  return read("./partners.json").organisations.map(({ name, role = "partner", campaigns }) => {
    const existing = store.one("SELECT id FROM orgs WHERE name = ?", name);
    const org = existing || store.createOrg(name, role);
    campaigns.forEach(({ startInDays, days, slots, ...c }) => {
      if (existing) return; // never move a campaign someone may have edited
      store.saveCampaign(org.id, { ...c, start: addDays(today, startInDays), end: addDays(today, startInDays + days - 1), districts: [...new Set(slots.map((n) => districts[(n - 1) % districts.length].code))] });
    });
    return { name, role, code: org.code };
  });
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const store = openStore(config.databasePath);
  const orgs = await seed(store, { live: hcmConfigured(), today: dayInZone(Date.now(), config.timeZone) });
  console.log("Demo organisations. Access codes are shown only once:");
  orgs.forEach((o) => console.log(`  ${o.name} (${o.role}): ${o.code || "already exists"}`));
  store.close();
}
