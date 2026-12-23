// Lets the usage page work out its numbers inside the page, without a server, with the same code as the server. Used only by make-preview.js.
import { DATA } from '../assistant/data.js';
import { createCalendarService } from '../assistant/answers/calendar-service.js';
import { createOverview, FILTERS } from '../assistant/answers/usage/overview.js';
import { createCalendar, ZONE } from '../assistant/answers/demo/calendar.js';

const calendar = createCalendar(DATA.today);
const service = createCalendarService({ url: 'http://calendar.sample', fetcher: async (url, options) => { const body = calendar.answer(url, options?.body ? JSON.parse(options.body) : undefined); return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body }; } });
const read = service.campaigns();
const lines = calendar.website;
const within = (from, to) => (w) => w.day >= from && w.day <= to;
const website = {
  ever: () => true,
  sum: (name, from, to) => lines.filter(within(from, to)).filter((w) => w.name === name && !w.part).reduce((n, w) => n + w.n, 0),
  top: (part, from, to, most = 8) => [...Map.groupBy(lines.filter(within(from, to)).filter((w) => w.part === part), (w) => w.value)].map(([name, own]) => ({ name, count: own.reduce((n, w) => n + w.n, 0) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, most),
  days: (name, from, to) => new Map(lines.filter(within(from, to)).filter((w) => w.name === name && !w.part).map((w) => [w.day, w.n])),
};
const overview = createOverview({
  config: { timeZone: ZONE, sample: true, links: {} }, today: () => DATA.today, campaigns: () => DATA.campaigns, flags: () => DATA.flags, service, meta: () => service.about(), log: { list: () => [] }, website,
  questions: (since) => calendar.questions.filter((q) => q.at >= since).sort((a, b) => b.at.localeCompare(a.at)), reading: () => ({ lastRead: DATA.readAt, stale: false }),
});

const network = window.fetch.bind(window);
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
window.fetch = async (url, options) => {
  const { pathname, searchParams } = new URL(url, location.href);
  const name = pathname.split('/v1/')[1];
  if (['overview', 'records'].includes(name)) {
    await read;
    const chosen = Object.fromEntries(FILTERS.map((k) => [k, searchParams.get(k)]).filter(([, v]) => v));
    const body = await overview[name === 'records' ? 'records' : 'read'](Number(searchParams.get('days') ?? 30), chosen);
    return reply(name === 'overview' ? { ...body, asks: false } : body);
  }
  if (name === 'ask') return reply({ error: { code: 'NO_AI', message: 'Questions in your own words need the server. The ready questions work.' } }, 503);
  return network(url, options);
};
