import { readFileSync } from "node:fs";
import { config, hcmConfigured } from "../lib/config.js";
import { addDays, dayInZone } from "../lib/dates.js";
import { applyHcm, fetchHcm } from "../lib/hcm.js";
import { openStore } from "../lib/store.js";

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));

/** Made-up workers with past campaigns, and approximate map points, for "Find workers". Adding them twice changes nothing. */
export const seedWorkers = (store, today) => {
  const districts = store.districts();
  if (!districts.length) return 0;
  const places = read("./places.json");
  districts.forEach((d) => { const point = places[d.state]?.[d.name]; if (point && d.lat === null) store.placeDistrict(d.code, ...point); });
  const { campaigns, workers } = read("./workers.json");
  const past = new Map(campaigns.map(({ id, startInDays, days, ...c }) => [id, { ...c, start: addDays(today, startInDays), end: addDays(today, startInDays + days - 1) }]));
  const list = workers.map(({ slot, work, ...w }, i) => ({ ...w, id: `sample-${i + 1}`, district: districts[(slot - 1) % districts.length].code, work: work.map((x) => ({ ...past.get(x.campaign), role: x.role })) }));
  store.addWorkers(list);
  return list.length;
};

/** Made-up results of partners' earlier campaigns, for the merge suggestion. They are marked as sample data. Adding them again replaces them. */
export const seedResults = (store, today) => {
  const districts = store.districts();
  if (!districts.length) return 0;
  return read("./results.json").organisations.flatMap(({ name, results }) => {
    const org = store.one("SELECT id FROM orgs WHERE name = ?", name);
    if (org) store.dropSampleResults(org.id);
    return org ? results.map(({ startInDays, days, slot, ...r }, i) => store.addPastResult(org.id, `sample-${org.id}-${i + 1}`, { ...r, sample: true, district: districts[(slot - 1) % districts.length].code, start: addDays(today, startInDays), end: addDays(today, startInDays + days - 1) })) : [];
  }).length;
};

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
  seedWorkers(store, today);
  const orgs = read("./partners.json").organisations.map(({ name, role = "partner", campaigns }) => {
    const existing = store.one("SELECT id FROM orgs WHERE name = ?", name);
    const org = existing || store.createOrg(name, role);
    if (!existing) store.setVerified(org.id, true);
    campaigns.forEach(({ startInDays, days, slots, ...c }) => {
      if (existing) return; // never move a campaign someone may have edited
      store.saveCampaign(org.id, { ...c, start: addDays(today, startInDays), end: addDays(today, startInDays + days - 1), districts: [...new Set(slots.map((n) => districts[(n - 1) % districts.length].code))] });
    });
    return { name, role, code: org.code };
  });
  seedResults(store, today);
  return orgs;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const store = openStore(config.databasePath);
  if (process.argv.includes("--workers")) {
    console.log(`Sample workers: ${seedWorkers(store, dayInZone(Date.now(), config.timeZone))}`);
    store.close();
    process.exit();
  }
  if (process.argv.includes("--results")) {
    console.log(`Sample past results: ${seedResults(store, dayInZone(Date.now(), config.timeZone))}`);
    store.close();
    process.exit();
  }
  const orgs = await seed(store, { live: hcmConfigured(), today: dayInZone(Date.now(), config.timeZone) });
  console.log("Sample organisations. Sign in with the name and this password, which is shown only once:");
  orgs.forEach((o) => console.log(`  ${o.name} (${o.role}): ${o.code || "already exists"}`));
  store.close();
}
