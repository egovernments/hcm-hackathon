import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { REASONS } from './assistant/service.js';
import { kindIn, typeName, sourceName } from './assistant/tools.js';
import { addDays } from './dates.js';
import { isEmail } from './mail.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));

// Questions to start with, by language. p is a place, k a kind of campaign, d some days.
const STARTS = {
  en: { month: (p) => `What is running ${p ? `in ${p} ` : ''}this month?`, where: (k) => `Where are the campaigns for ${k}?`, clash: (p) => `Any overlaps in ${p}?`, free: (p, d, k) => `Can I run ${k} in ${p} from ${d}?`, changed: 'What changed this week?', what: 'What is this calendar?', add: 'How do I add a campaign?', to: 'to' },
  fr: { month: (p) => `Quelles campagnes sont en cours ce mois-ci${p ? `, ${p}` : ''} ?`, where: (k) => `Où sont les campagnes : ${k} ?`, clash: (p) => `Des chevauchements à ${p} ?`, free: (p, d, k) => `Puis-je mener une campagne ${k} à ${p} du ${d} ?`, changed: 'Qu’est-ce qui a changé cette semaine ?', what: 'À quoi sert ce calendrier ?', add: 'Comment ajouter une campagne ?', to: 'au' },
  pt: { month: (p) => `Que campanhas decorrem este mês${p ? ` em ${p}` : ''}?`, where: (k) => `Onde há campanhas: ${k}?`, clash: (p) => `Há sobreposições em ${p}?`, free: (p, d, k) => `Posso fazer uma campanha de ${k} em ${p} de ${d}?`, changed: 'O que mudou esta semana?', what: 'O que é este calendário?', add: 'Como junto uma campanha?', to: 'a' },
  hi: { month: (p) => `इस महीने ${p ? `${p} में ` : ''}क्या चल रहा है?`, where: (k) => `${k} के अभियान कहाँ हैं?`, clash: (p) => `${p} में कोई टकराव है?`, free: (p, d, k) => `क्या मैं ${p} में ${d} तक ${k} अभियान चला सकता हूँ?`, changed: 'इस हफ़्ते क्या बदला?', what: 'यह कैलेंडर क्या है?', add: 'अभियान कैसे जोड़ें?', to: 'से' },
  sw: { month: (p) => `Kampeni zipi zinaendelea mwezi huu${p ? `, ${p}` : ''}?`, where: (k) => `Kampeni za ${k} ziko wapi?`, clash: (p) => `Kuna migongano ${p}?`, free: (p, d, k) => `Naweza kufanya kampeni ya ${k} ${p} tarehe ${d}?`, changed: 'Nini kimebadilika wiki hii?', what: 'Kalenda hii ni nini?', add: 'Naongezaje kampeni?', to: 'hadi' },
  ar: { month: (p) => `ما الحملات الجارية هذا الشهر${p ? ` في ${p}` : ''}؟`, where: (k) => `أين حملات ${k}؟`, clash: (p) => `هل توجد تداخلات في ${p}؟`, free: (p, d, k) => `هل يمكنني تنفيذ حملة ${k} في ${p} من ${d}؟`, changed: 'ما الذي تغيّر هذا الأسبوع؟', what: 'ما هذا التقويم؟', add: 'كيف أضيف حملة؟', to: 'إلى' },
  es: { month: (p) => `¿Qué campañas hay este mes${p ? ` en ${p}` : ''}?`, where: (k) => `¿Dónde hay campañas de ${k}?`, clash: (p) => `¿Hay coincidencias en ${p}?`, free: (p, d, k) => `¿Puedo hacer una campaña de ${k} en ${p} del ${d}?`, changed: '¿Qué cambió esta semana?', what: '¿Qué es este calendario?', add: '¿Cómo añado una campaña?', to: 'al' },
};
// Six days in the middle of next month, to show how planned dates are checked.
function sampleDays(today, lang, to) {
  const first = addDays(`${addDays(`${today.slice(0, 7)}-01`, 32).slice(0, 7)}-01`, 11);
  const last = new Date(`${addDays(first, 5)}T00:00:00Z`).toLocaleDateString({ en: 'en-GB', fr: 'fr-FR', pt: 'pt-PT', hi: 'hi-IN', sw: 'sw-KE', ar: 'ar-EG-u-nu-latn', es: 'es-ES' }[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `${Number(first.slice(8))} ${to} ${last}`;
}

export function createApp({ store, sync, assistant, openTools, config, reads, usage = null, mail = null, log = () => {} }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  // A visits report shown inside the usage page. Only its own address may be framed.
  const framed = config.usage.reportUrl ? ` frame-src ${new URL(config.usage.reportUrl).origin};` : '';
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
      'Content-Security-Policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;${framed} frame-ancestors 'self' ${config.allowedOrigins.join(' ')}`.trim(),
    });
    // The website sends its counts with sendBeacon, which always asks for credentials. Nothing here uses a cookie.
    const origin = req.get('Origin');
    if (origin && config.allowedOrigins.includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Credentials': 'true' });
      res.vary('Origin');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    return next();
  });
  app.use(express.json({ limit: '20kb' }));
  const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

  const recent = new Map();
  const notTooFast = (req, res, next) => {
    const minute = Math.floor(Date.now() / 60000);
    if (recent.minute !== minute) { recent.clear(); recent.minute = minute; }
    const n = (recent.get(req.ip) ?? 0) + 1;
    recent.set(req.ip, n);
    return n > config.assistant.perMinute ? fail(res, 429, 'TOO_FAST', 'That is a lot of questions at once. Wait a minute and try again.') : next();
  };
  // Needs the key. Without one set, only this computer may call it.
  const hasKey = (key) => (req) => {
    const given = Buffer.from(req.get('X-Api-Key') ?? '');
    const wanted = Buffer.from(key);
    const local = !req.get('X-Forwarded-For') && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    return key ? given.length === wanted.length && timingSafeEqual(given, wanted) : local;
  };
  const needs = (allowed) => (req, res, next) => (allowed(req) ? next() : fail(res, 401, 'KEY_NEEDED', 'This call needs the X-Api-Key header'));
  const keyOnly = needs(hasKey(config.apiKey));

  const reading = () => { const s = sync.state(); return reads ? { lastRead: s.lastGood, stale: Boolean(s.problem) } : null; };

  const api = express.Router();
  api.get('/health', (req, res) => {
    store.get('SELECT 1');
    res.json({ status: 'UP', ai: assistant.ai ? 'on' : 'off', campaigns: reading() });
  });

  // Questions to start with, made from the places and types that are really in the calendar.
  api.get('/suggestions', (req, res) => {
    // Without AI only English is understood, so only English is offered.
    const lang = assistant.ai && Object.hasOwn(STARTS, req.query.lang) ? req.query.lang : 'en';
    const q = STARTS[lang];
    const tools = openTools();
    const coming = tools.all.filter((c) => c.end >= tools.today);
    // The place on the page, when there is one: the questions are then about it.
    const said = typeof req.query.place === 'string' ? req.query.place.trim().toLowerCase() : '';
    const here = said && tools.places.find((p) => p.name.toLowerCase() === said)?.name;
    const near = here ? coming.map((c) => ({ ...c, areas: c.areas.filter((a) => [a.country, a.region, a.district].includes(here)) })).filter((c) => c.areas.length) : coming;
    const most = (items) => [...Map.groupBy(items, (x) => x)].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    const district = most(near.flatMap((c) => c.areas.map((a) => a.district)));
    // A country with no campaign yet still gets a question of its own.
    const other = said && !here && /^[\p{L}\p{M} .,'’()-]{2,60}$/u.test(said) ? req.query.place.trim() : null;
    const region = here || other || most(coming.flatMap((c) => c.areas.map((a) => a.region).filter(Boolean)));
    const type = kindIn(lang, most(near.map((c) => c.type)));
    res.json({ today: tools.today, questions: other ? [q.month(other), q.add, q.changed] : district ? [q.free(district, sampleDays(tools.today, lang, q.to), type), q.clash(district), q.month(region), q.where(type), q.changed] : [q.what, q.add], words: [...new Set([...tools.places.map((p) => p.name), ...coming.map((c) => c.name)])].slice(0, 300), ai: assistant.ai, reachOut: mail ? (config.sample ? 'demo' : 'on') : null });
  });

  // Lines of JSON: first what is being looked up, then the answer.
  api.post('/ask', notTooFast, async (req, res) => {
    const { question, talkId, page } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) return fail(res, 400, 'NO_QUESTION', 'Write a question');
    if (question.length > 600) return fail(res, 400, 'TOO_LONG', 'Keep the question under 600 letters');
    res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    const send = (line) => { if (!res.destroyed) res.write(`${JSON.stringify(line)}\n`); };
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    try {
      await sync.fresh?.();
      const answer = await assistant.ask({ question, talkId, page: page && typeof page === 'object' ? page : null, signal: gone.signal, onWords: (words) => send({ words }), onStep: (tool, input) => send({ step: tool, about: { place: input.place ?? null, type: input.type ?? null } }) });
      send({ answer });
    } catch (error) {
      if (!error.code || !error.status) log(`question failed: ${error.stack}`);
      send({ error: { code: error.status ? error.code : 'PROBLEM', message: error.status ? error.message : 'I could not answer just now. Try again in a moment.' } });
    }
    return res.end();
  });
  // A message to the team, sent by email. The words and the address are not kept here and never go to Claude.
  const sent = { day: '', all: 0, by: new Map() };
  api.post('/reach-out', async (req, res) => {
    if (!mail) return fail(res, 404, 'NOT_FOUND', 'Messages are not switched on');
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!message) return fail(res, 400, 'NO_MESSAGE', 'Write a message');
    if (message.length > 1500) return fail(res, 400, 'TOO_LONG', 'Keep the message under 1500 letters');
    if (!isEmail(email)) return fail(res, 400, 'BAD_EMAIL', 'Write your email address, so that the team can reply');
    const hour = new Date().toISOString().slice(0, 13);
    if (sent.day !== hour.slice(0, 10)) { sent.day = hour.slice(0, 10); sent.all = 0; sent.by.clear(); }
    const who = `${hour} ${req.ip}`;
    if (sent.all >= config.reachOut.perDay || (sent.by.get(who) ?? 0) >= 10) return fail(res, 429, 'TOO_MANY', 'Too many messages were sent. Try again later.');
    sent.all += 1;
    sent.by.set(who, (sent.by.get(who) ?? 0) + 1);
    try {
      await mail({ replyTo: email, subject: 'Campaign calendar: a question from the chat', text: `${message}\n\nFrom: ${email}\nReply to this email to answer.` });
      return res.sendStatus(204);
    } catch (error) {
      log(`message not sent: ${error.message}`);
      return fail(res, 502, 'NOT_SENT', 'The message was not sent. Try again in a moment.');
    }
  });
  api.post('/answers/:id/rating', (req, res) => {
    const { useful, reason = null } = req.body ?? {};
    if (![true, false, null].includes(useful)) return fail(res, 400, 'BAD_RATING', 'useful must be true, false or null');
    if (reason !== null && !REASONS.includes(reason)) return fail(res, 400, 'BAD_REASON', `reason must be one of ${REASONS.join(', ')}`);
    return assistant.rate(req.params.id, useful, reason) ? res.sendStatus(204) : fail(res, 404, 'NOT_FOUND', 'This answer was not found');
  });

  api.get('/insights', keyOnly, (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 366) return fail(res, 400, 'BAD_DAYS', 'days must be from 1 to 366');
    return res.json(assistant.insights(days));
  });
  api.post('/sync', keyOnly, async (req, res) => {
    if (!reads) return fail(res, 409, 'NO_SOURCE', 'No calendar address is set');
    const summary = await sync.now();
    return summary ? res.json({ summary }) : fail(res, 502, 'NOT_READ', sync.state().problem);
  });
  api.use((req, res) => fail(res, 404, 'NOT_FOUND', 'There is no such address'));

  app.use('/assistant/v1', api);
  // Its own key: the key of the chat does not open it.
  // The page sits under /assistant, so that one proxy address, whatever its name, opens the chat and this page.
  if (usage) {
    const page = usage.router({ keyOnly: needs(hasKey(config.usage.key)), notTooFast, fail });
    app.get('/usage/', (req, res) => res.redirect(`${req.path.endsWith('/') ? '../' : ''}assistant/usage/`));
    app.use('/usage', page);
    app.use('/assistant/usage', page);
  } else app.use('/assistant/usage', (req, res) => fail(res, 404, 'NOT_FOUND', 'There is no such address'));
  // The chat has no page of its own: it lives on the calendar's page. With made-up data there is a bare page to try it.
  app.get('/assistant/', (req, res) => {
    if (config.links.CALENDAR_URL) return res.redirect(config.links.CALENDAR_URL);
    if (config.sample) return res.sendFile(fileURLToPath(new URL('../demo/chat.html', import.meta.url)));
    fail(res, 404, 'NOT_FOUND', 'The chat is on the calendar page');
  });
  app.use('/assistant', express.static(PUBLIC, { index: false, setHeaders: (res, file) => { if (file.endsWith('.js')) res.set({ 'Access-Control-Allow-Origin': '*' }); } }));
  app.get('/', (req, res) => res.redirect('/assistant/'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status >= 400 && error.status < 500) return fail(res, error.status, 'BAD_REQUEST', 'The request could not be read');
    log(`request failed: ${error.stack ?? error}`);
    return fail(res, 500, 'PROBLEM', 'Something went wrong here');
  });
  return app;
}
