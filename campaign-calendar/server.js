import nodemailer from "nodemailer";
import { createApp } from "./app.js";
import { createAdviser, createKindReader, createPlanReader, createQueryWriter, createReader } from "./lib/claude.js";
import { config, hcmConfigured } from "./lib/config.js";
import { dayInZone } from "./lib/dates.js";
import { fetchFacts } from "./lib/facts.js";
import { applyHcm, fetchHcm } from "./lib/hcm.js";
import { createNotifier } from "./lib/notify.js";
import { openStore } from "./lib/store.js";

const store = openStore(config.databasePath);
const mailer = config.smtpUrl && config.mailFrom ? nodemailer.createTransport(config.smtpUrl) : null;
const notifier = createNotifier({ store, mailer, from: config.mailFrom, publicUrl: config.publicUrl, windowDays: config.windowDays, today: () => dayInZone(Date.now(), config.timeZone) });
const syncState = {};
const missing = new Set();

const FACTS_MS = 3600000; // targets, staff and progress take many calls, so they are read less often
let factsAt = 0;
const readFacts = async (raw) => {
  if (Date.now() - factsAt < FACTS_MS) return;
  factsAt = Date.now();
  const today = dayInZone(factsAt, config.timeZone), known = new Map(raw.map((c) => [c.campaignNumber || c.id, c]));
  const launched = store.campaigns().filter((c) => c.source === "HCM" && c.status === "confirmed" && c.end >= today && c.districts.length).map((c) => {
    const { reference } = c, from = known.get(reference);
    return { ...c, reference, beneficiaryType: from?.additionalDetails?.beneficiaryType, cycles: from?.deliveryRules?.[0]?.cycles?.length || 1 };
  });
  try {
    const facts = await fetchFacts(launched, { today, timeZone: config.timeZone });
    if (facts) { store.saveFacts(facts); console.log(`HCM details: ${facts.details.length} campaigns, ${facts.pairs.length} pairs share staff or stores`); }
  } catch (e) { console.error("HCM details could not be read:", e.message); }
};

let running = null;
const syncOnce = async () => {
  try {
    const raw = await fetchHcm();
    const counts = applyHcm(store, raw, { timeZone: config.timeZone, districtLevel: config.hcm.districtLevel, exclude: config.hcm.exclude, missing });
    Object.assign(syncState, { at: Date.now(), error: null, hidden: counts.hidden });
    store.log("hcm_synced", null, counts);
    store.overlaps(config.windowDays);
    readFacts(raw.campaigns); // on its own, so that slow details never hold up the campaigns
    await notifier.run();
    console.log("HCM sync:", JSON.stringify(counts));
    return counts;
  } catch (e) {
    syncState.error = "HCM could not be read";
    console.error("HCM sync failed:", e.message);
    return null;
  }
};
const sync = () => (running ??= syncOnce().finally(() => { running = null; }));

const live = hcmConfigured();
if (live) {
  sync();
  setInterval(sync, config.hcm.syncMinutes * 60000);
}
// Campaigns come into the "starting soon" window as days pass, even when nothing is edited
setInterval(() => notifier.run().catch((e) => console.error("Alerts failed:", e.message)), 3600000);

const app = createApp({ store, notifier, config, sync: live ? sync : null, syncState, readQuestion: config.askEnabled ? createReader() : null, writeQuery: config.askEnabled ? createQueryWriter() : null, readPlan: config.askEnabled ? createPlanReader() : null, readKind: config.askEnabled ? createKindReader() : null, advise: config.askEnabled ? createAdviser() : null });
// Linked sheets are read once a day, starting soon after the server does
const readSheets = () => app.readSheets().catch((e) => console.error("Linked sheets failed:", e.name));
setTimeout(readSheets, 30000).unref();
setInterval(readSheets, 3600000);
app.listen(config.port, config.host, () => {
  console.log(`Campaign calendar on ${config.publicUrl}  HCM: ${live ? "live" : "not connected"}  Email: ${mailer ? "on" : "off"}  Questions: ${config.askEnabled ? "on" : "off"}`);
});
