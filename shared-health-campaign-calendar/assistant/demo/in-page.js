// Lets the chat answer inside the page, without a server and without AI. Used only by make-preview.js.
import { DATA } from './data.js';
import { createHelp } from './answers/assistant/help.js';
import { readMarks } from './answers/assistant/marks.js';
import { simpleAnswer } from './answers/assistant/simple.js';
import { createTools } from './answers/assistant/tools.js';
import { createCalendarService } from './answers/calendar-service.js';
import { createCalendar, ZONE } from './answers/demo/calendar.js';

const help = createHelp();
const calendar = createCalendar(DATA.today);
const service = createCalendarService({ url: 'http://calendar.sample', fetcher: async (url, options) => { const body = calendar.answer(url, options?.body ? JSON.parse(options.body) : undefined); return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body }; } });
const read = service.campaigns();
const openTools = createTools({
  flags: () => DATA.flags, service, zone: ZONE,
  campaigns: () => DATA.campaigns, today: () => DATA.today, syncState: () => ({ lastGood: DATA.readAt }), help,
  changes: (since) => ({ since: DATA.changes.since, items: DATA.changes.items.filter((x) => x.on >= since.slice(0, 10)) }),
});
const talks = new Map();

async function answer({ question, talkId, page }) {
  await read;
  const talk = talks.get(talkId) ?? { id: crypto.randomUUID(), known: {}, waiting: null };
  talks.set(talk.id, talk);
  const tools = openTools();
  const whole = talk.waiting ? `${talk.waiting} ${question}` : question;
  const open = page?.place ? tools.findPlace(page.place, { asked: false }) : {};
  const r = await simpleAnswer(whole, tools, help, { ...talk.known, place: talk.known.place ?? (talk.known.everywhere ? undefined : open.place?.label), missing: open.problem && !open.choose ? page.place : null });
  talk.waiting = r.asked ? whole : null;
  talk.known = r.known ?? talk.known;
  return {
    id: crypto.randomUUID(), talkId: talk.id, mode: 'simple', text: readMarks(r.text, new Map()).text, choices: r.choices, links: [], message: null, views: r.views,
    filter: r.views.find((v) => v.filter)?.filter ?? null, asked: null, readAt: tools.readAt, declined: false, fixed: null, cut: false, notRead: false,
    campaignIds: [...new Set(r.views.flatMap((v) => v.rows?.map((x) => x.id) ?? v.clashes?.flatMap((k) => k.campaigns.map((c) => c.id)) ?? v.items?.map((x) => x.id) ?? []))],
    from: r.views.length ? 'calendar' : r.looked?.includes('search_help') ? 'help' : null,
  };
}

const network = window.fetch.bind(window);
window.fetch = async (url, options) => {
  const path = String(url);
  if (path.endsWith('/v1/ask')) return new Response(`${JSON.stringify({ answer: await answer(JSON.parse(options.body)) })}\n`);
  if (path.endsWith('/v1/reach-out') || path.endsWith('/rating')) return new Response(null, { status: 204 });
  return network(url, options);
};
