import nodemailer from "nodemailer";
import { createApp } from "./app.js";
import { createReader } from "./lib/claude.js";
import { config, hcmConfigured } from "./lib/config.js";
import { dayInZone } from "./lib/dates.js";
import { applyHcm, createHcmDraft, fetchHcm } from "./lib/hcm.js";
import { createNotifier } from "./lib/notify.js";
import { openStore } from "./lib/store.js";

const store = openStore(config.databasePath);
const mailer = config.smtpUrl && config.mailFrom ? nodemailer.createTransport(config.smtpUrl) : null;
const notifier = createNotifier({ store, mailer, from: config.mailFrom, publicUrl: config.publicUrl, windowDays: config.windowDays, today: () => dayInZone(Date.now(), config.timeZone) });
const syncState = {};
const missing = new Set();

let running = null;
const syncOnce = async () => {
  try {
    const counts = applyHcm(store, await fetchHcm(), { timeZone: config.timeZone, districtLevel: config.hcm.districtLevel, exclude: config.hcm.exclude, missing });
    Object.assign(syncState, { at: Date.now(), error: null, hidden: counts.hidden });
    store.log("hcm_synced", null, counts);
    store.overlaps(config.windowDays);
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

createApp({ store, notifier, config, sync: live ? sync : null, syncState, readQuestion: config.askEnabled ? createReader() : null, createDraft: live ? (campaign) => createHcmDraft(campaign, config.timeZone) : null }).listen(config.port, config.host, () => {
  console.log(`Campaign calendar on ${config.publicUrl}  HCM: ${live ? "live" : "not connected"}  Email: ${mailer ? "on" : "off"}  Questions: ${config.askEnabled ? "on" : "off"}`);
});
