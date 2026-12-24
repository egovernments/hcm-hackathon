// The usage page and its calls. Everything here is off unless USAGE_PAGE=on, and a fault here never reaches the chat.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { listCampaigns, listDecided, listFlags } from '../campaigns.js';
import { costOf } from '../assistant/claude.js';
import { createAsk } from './ask.js';
import { createLog } from './log.js';
import { createOverview, FILTERS, PERIODS } from './overview.js';
import { createWatch } from './watch.js';
import { createWebsite } from './website.js';

const MOST_A_MINUTE = 600;
const PUBLIC = fileURLToPath(new URL('../../public/usage', import.meta.url));
const short = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 300;
// The choices of the page, or null when one of them is not a short text.
const chosenIn = (given) => { const all = FILTERS.map((k) => [k, given?.[k]]).filter(([, v]) => v !== undefined && v !== ''); return all.every(([, v]) => short(v)) ? Object.fromEntries(all) : null; };

export function createUsage({ store, config, today, reading, claude = null, fresh = () => {}, service = null, withoutDistrict, log: say }) {
  const log = createLog(store, config.timeZone);
  const website = createWebsite(store, today);
  const overview = createOverview({ config, today, campaigns: () => listCampaigns(store), flags: () => listFlags(store), service, meta: () => service?.about() ?? new Map(), log, website, questions: (since) => store.all("SELECT at, topic, place, outcome, useful, cost, words FROM question WHERE at >= ? AND outcome <> 'stopped' ORDER BY at DESC", since), reading, withoutDistrict, say });
  const answers = createAsk({ claude, store, config: config.assistant, overview: overview.read, log: say });
  const watch = createWatch({ log, campaigns: () => listCampaigns(store), decided: () => listDecided(store), today });
  // The team's calendar service keeps its own history. Any other calendar is compared with the reading before.
  const look = () => {
    if (service) return;
    // Before the first good reading an empty calendar would look like campaigns that were removed.
    if (reading() && !reading().lastRead) return;
    try { store.transaction(watch); } catch (error) { say(`usage page: calendar not compared: ${error.message}`); }
  };
  return {
    log, look, website, overview,
    start() {
      const from = new Date(Date.now() - config.usage.keepDays * 86400000).toISOString();
      log.forget(from);
      website.forget(from.slice(0, 10));
      const timer = setInterval(look, 30000);
      timer.unref();
      return () => clearInterval(timer);
    },
    router({ keyOnly, notTooFast, fail }) {
      const router = express.Router();
      // Its own count, so that clicks in the calendar never use up somebody's questions to the chat.
      const recent = new Map();
      const notFlooding = (req, res, next) => {
        const minute = Math.floor(Date.now() / 60000);
        if (recent.minute !== minute) { recent.clear(); recent.minute = minute; }
        recent.set(req.ip, (recent.get(req.ip) ?? 0) + 1);
        return recent.get(req.ip) > MOST_A_MINUTE ? fail(res, 429, 'TOO_FAST', 'Too many events at once') : next();
      };
      // overview: the numbers. records: every campaign, overlap and organisation behind them. Both take the same choices.
      router.get(['/v1/overview', '/v1/records'], keyOnly, async (req, res) => {
        const days = Number(req.query.days ?? 30);
        if (!PERIODS.includes(days)) return fail(res, 400, 'BAD_DAYS', `days must be one of ${PERIODS.join(', ')}`);
        const chosen = chosenIn(req.query);
        if (!chosen) return fail(res, 400, 'BAD_FILTER', `${FILTERS.join(', ')}: each can be given once, with at most 300 characters`);
        await fresh();
        look();
        try { return res.json(req.path.endsWith('records') ? await overview.records(days, chosen) : { ...await overview.read(days, chosen), asks: answers.ready, report: config.usage.reportUrl || null }); } catch (error) { say(`usage page: numbers not worked out: ${error.stack}`); return fail(res, 502, 'PROBLEM', 'The numbers could not be read just now. Try again in a moment.'); }
      });
      // The website's own events. Open like the website itself, so only counts are kept.
      router.post('/v1/website', notFlooding, (req, res) => (website.add(req.body?.events) === null ? fail(res, 400, 'BAD_EVENTS', 'events must be a list of at most 100 events') : res.sendStatus(204)));
      router.post('/v1/ask', keyOnly, notTooFast, async (req, res) => {
        const { question, days = 30, filters = {} } = req.body ?? {};
        if (!short(question)) return fail(res, 400, 'BAD_QUESTION', 'question must be 1 to 300 characters');
        if (!PERIODS.includes(days)) return fail(res, 400, 'BAD_DAYS', `days must be one of ${PERIODS.join(', ')}`);
        const chosen = chosenIn(filters);
        if (!chosen) return fail(res, 400, 'BAD_FILTER', `filters can hold ${FILTERS.join(', ')}`);
        try { return res.json(await answers.ask({ question, days, chosen, costOf, signal: AbortSignal.timeout(25000) })); } catch (error) {
          if (!error.code || !Number.isInteger(error.status) || !['LIMIT', 'NO_AI'].includes(error.code)) { say(`usage page: question failed: ${error.message}`); return fail(res, 502, 'PROBLEM', 'I could not answer just now. The figures on the page still work.'); }
          return fail(res, error.status, error.code, error.message);
        }
      });
      router.use(express.static(PUBLIC, { setHeaders: (res, file) => { if (file.endsWith('.woff2')) res.set({ 'Cache-Control': 'public, max-age=604800' }); } }));
      router.use((req, res) => fail(res, 404, 'NOT_FOUND', 'There is no such address'));
      return router;
    },
  };
}
