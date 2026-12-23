import { createApp } from './server.js';
import { readConfig } from './config.js';
import { createCalendarSync } from './calendar-source.js';
import { createHcmClient } from './hcm/client.js';
import { listCampaigns, listChanges, listFlags, listVerdicts } from './campaigns.js';
import { today } from './dates.js';
import { createClaude } from './assistant/claude.js';
import { createHelp, createLinks } from './assistant/help.js';
import { createAssistant } from './assistant/service.js';
import { createTools } from './assistant/tools.js';
import { createMailer } from './mail.js';
import { openStore } from './store.js';
import { createSync } from './sync.js';
import { createUsage } from './usage/routes.js';

export function start(env = process.env, { claude, mail, quiet = false } = {}) {
  const config = readConfig(env);
  if (config.hcm.enabled && !config.hcm.tenantId) throw new Error('HCM_TENANT_ID is needed when HCM_URL is set');
  if ([config.hcm.enabled, config.calendar.url, config.calendar.serviceUrl].filter(Boolean).length > 1) throw new Error('Set only one of HCM_URL, CALENDAR_SEARCH_URL and CALENDAR_SERVICE_URL');
  const fromCalendar = Boolean(config.calendar.url || config.calendar.serviceUrl);
  const reads = config.hcm.enabled || fromCalendar;
  const log = (message) => quiet || console.log(`${new Date().toISOString()} ${message}`);
  const store = openStore(config.dbFile);
  const sync = fromCalendar ? createCalendarSync({ store, config, log }) : createSync({ store, client: createHcmClient(config.hcm), config, log });
  const help = createHelp();
  const openTools = createTools({ campaigns: () => listCampaigns(store), today: () => config.fixedToday ?? today(config.timeZone), syncState: () => (reads ? sync.state() : null), help, changes: (since) => listChanges(store, since), verdicts: () => listVerdicts(store), flags: () => (config.calendar.serviceUrl ? listFlags(store) : null), service: sync.service ?? null, fileUrl: config.calendar.publicUrl, zone: config.timeZone });
  const ai = claude ?? createClaude(config.assistant);
  const assistant = createAssistant({ claude: ai, tools: openTools, help, links: createLinks(config.links), store, config: config.assistant, log });
  const usage = config.usage.on ? createUsage({ store, config, claude: ai, today: () => config.fixedToday ?? today(config.timeZone), fresh: () => sync.fresh?.(), service: sync.service ?? null, withoutDistrict: () => sync.state().withoutDistrict ?? 0, reading: () => (reads ? { lastRead: sync.state().lastGood, problem: sync.state().problem } : null), log }) : null;
  const stopUsage = usage?.start();
  const server = createApp({ store, sync, assistant, openTools, config, reads, usage, log, mail: mail ?? (config.reachOut && createMailer(config.reachOut)) }).listen(config.port, '0.0.0.0', (error) => {
    if (error) { console.error(`could not start: ${error.message}`); process.exit(1); }
    log(`campaign assistant is up on port ${config.port}`);
  });
  let timer;
  if (reads) {
    sync.now().then((s) => s && log(`campaigns read: ${JSON.stringify(s)}`));
    timer = setInterval(() => sync.now(), config.sync.minutes * 60000);
  }
  return { server, store, sync, config, usage, stop: () => { clearInterval(timer); stopUsage?.(); server.closeAllConnections(); return new Promise((done) => { server.close(() => { store.close(); done(); }); }); } };
}

if (import.meta.main) {
  try {
    const app = start();
    const end = () => app.stop().then(() => process.exit(0));
    process.once('SIGTERM', end);
    process.once('SIGINT', end);
  } catch (error) {
    console.error(`could not start: ${error.message}`);
    process.exit(1);
  }
}
