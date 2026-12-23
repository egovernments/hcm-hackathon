// A question from start to end: hold back what must not go out, ask Claude or answer without it, and write down how it went.
import { createHash, randomUUID } from 'node:crypto';
import { createCheck } from './check.js';
import { hidePersonal, isRude } from './guard.js';
import { readMarks } from './marks.js';
import { saysHere, simpleAnswer } from './simple.js';
import { askClaude, VERSION } from './talk.js';
import { clean } from './words.js';

const HOUR = 3600000;
const TOPICS = { find_campaigns: 'campaigns', calendar_overview: 'campaigns', campaign_details: 'campaigns', find_clashes: 'clashes', check_dates: 'dates', find_free_days: 'dates', what_changed: 'changes', busy_places: 'campaigns', overlap_details: 'clashes', organisations: 'campaigns', whats_on: 'campaigns', free_places: 'dates', overlap_rules: 'help', campaign_history: 'changes', calendar_file: 'my_calendar', search_help: 'help' };
export const REASONS = ['wrong', 'old', 'not_my_question', 'too_long', 'language'];
const RUDE_REPLY = 'Please keep it respectful. Tell me what you need to know about campaigns and I will help.';

export function createAssistant({ claude, tools: openTools, help, links, store, config, log = () => {} }) {
  const talks = new Map();
  let day = '';
  let used = 0;
  // First questions already answered from the same calendar: the same words again cost nothing and come at once.
  const ready = new Map();

  // Questions are kept only for a while, to see what the calendar could not answer.
  const forgetOld = () => store.run('DELETE FROM question WHERE at < ?', new Date(Date.now() - (config.keepDays ?? 90) * 24 * HOUR).toISOString());
  forgetOld();

  function talkFor(id) {
    for (const [key, t] of talks) if (t.at < Date.now() - HOUR || talks.size > 2000) talks.delete(key); else break;
    const talk = (typeof id === 'string' && talks.get(id)) || { id: randomUUID(), turns: [], known: {}, busy: false };
    talks.delete(talk.id);
    talk.at = Date.now();
    talks.set(talk.id, talk);
    return talk;
  }

  async function withoutClaude(asked, talk, tools, place, missing) {
    // "Where?" was asked, so this reply is only the place: put it together with the question it belongs to.
    const whole = talk.waiting ? `${talk.waiting} ${asked}` : asked;
    const r = await simpleAnswer(whole, tools, help, { ...talk.known, place: talk.known.place ?? (talk.known.everywhere ? undefined : place ?? undefined), missing });
    talk.waiting = r.asked ? whole : null;
    talk.known = r.known ?? talk.known;
    const { text, links: found } = readMarks(r.text, links);
    return { message: null, looked: r.looked ?? [], ...r, text, links: found };
  }

  return {
    ai: Boolean(claude),
    async ask({ question, talkId, page, onStep = () => {}, onWords = () => {}, signal }) {
      const talk = talkFor(talkId);
      if (talk.busy) throw Object.assign(new Error('The last question is still being answered'), { code: 'BUSY', status: 409 });
      if (isRude(question)) return { id: null, talkId: talk.id, mode: 'held', text: RUDE_REPLY, choices: [], links: [], message: null, views: [], campaignIds: [], declined: true, fixed: 'rude', asked: null };
      const { text: asked, removed } = hidePersonal(question.trim());
      const id = randomUUID();
      const began = Date.now();
      const spent = { first: null, in: 0, out: 0, cost: null };
      const tools = openTools();
      const open = page?.place ? tools.findPlace(String(page.place).slice(0, 120), { asked: false }) : {};
      const place = open.place?.label;
      // The page shows a place that no campaign here has. "Here" then has no answer, and must not turn into the whole calendar.
      const missing = open.problem && !open.choose && /^[\p{L}\p{M}'’ .,()-]{2,60}$/u.test(page.place) ? page.place : null;
      talk.busy = true;
      // Written down before anyone answers, so a question is not lost when something breaks half way.
      store.run("INSERT INTO question (id, talk, at, mode, words, outcome, version) VALUES (?,?,?,?,?,'failed',?)", id, talk.id, new Date().toISOString(), 'simple', asked, VERSION);
      try {
        if (day !== tools.today) { day = tools.today; used = 0; forgetOld(); }
        let answer = null;
        let mode = 'simple';
        const spentToday = store.get('SELECT coalesce(sum(cost), 0) AS usd FROM question WHERE at >= ?', new Date(new Date().setHours(0, 0, 0, 0)).toISOString()).usd;
        const over = used >= config.dailyLimit || spentToday * 100 >= config.dailyCents;
        const key = talk.turns.length ? null : createHash('sha256').update(JSON.stringify([asked.toLowerCase().replace(/[\s?!.]+/g, ' ').trim(), place, missing, tools.today, tools.state(), claude?.model])).digest('hex');
        const kept = key && ready.get(key);
        if (claude && kept) {
          const { turn, facts, ...rest } = structuredClone(kept);
          talk.turns.push(turn);
          talk.check = createCheck(facts);
          answer = rest;
          mode = 'ai';
        } else if (missing && saysHere(asked) && !tools.places.some((p) => clean(asked).includes(clean(p.name)))) {
          answer = await withoutClaude(asked, talk, tools, place, missing);
        } else if (claude && !over) {
          used += 1;
          const before = talk.turns.length;
          try {
            const limit = AbortSignal.timeout(config.answerMs);
            answer = await askClaude({ claude, question: asked, page: place, missing, talk, tools, links, signal: signal ? AbortSignal.any([signal, limit]) : limit, onStep, onWords, spent, log });
            mode = 'ai';
            if (key && !answer.missed && !answer.declined && !answer.cut && !answer.notRead && talk.turns.length === 1) {
              if (ready.size >= 200) ready.delete(ready.keys().next().value);
              ready.set(key, structuredClone({ ...answer, turn: talk.turns[0], facts: talk.check.facts() }));
            }
          } catch (error) {
            talk.turns.length = Math.min(talk.turns.length, before);
            if (signal?.aborted) {
              store.run("UPDATE question SET mode = 'ai', outcome = 'stopped', ms = ?, tokens_in = ?, tokens_out = ?, cost = ?, model = ? WHERE id = ?", Date.now() - began, spent.in, spent.out, spent.cost, claude.model ?? null, id);
              throw Object.assign(new Error('Stopped'), { code: 'STOPPED', status: 499 });
            }
            log(`answered without AI: ${error?.name} ${error?.status ?? ''} ${error?.message}`);
            onWords('');
          }
        }
        if (answer) talk.waiting = null;
        else answer = await withoutClaude(asked, talk, tools, place, missing);

        const filter = answer.views.find((v) => v.filter)?.filter ?? null;
        const nothing = answer.views.length ? answer.views.every((v) => v.total === 0) : Boolean(tools.unknownPlace());
        const outcome = answer.declined ? 'declined' : answer.missed ? 'missed' : answer.cut ? 'cut' : nothing ? 'none_found' : answer.asked ? 'asked_back' : 'answered';
        const topic = answer.looked.map((n) => TOPICS[n]).filter(Boolean).at(-1) ?? { campaigns: 'campaigns', clashes: 'clashes', plan: 'dates', free: 'dates', changes: 'changes' }[answer.views[0]?.kind] ?? null;
        store.run('UPDATE question SET mode = ?, outcome = ?, topic = ?, place = ?, looked = ?, ms = ?, first_ms = ?, model = ?, tokens_in = ?, tokens_out = ?, cost = ? WHERE id = ?',
          mode, outcome, topic, filter?.place ?? tools.unknownPlace() ?? place ?? null, answer.looked.join(','), Date.now() - began, spent.first, mode === 'ai' ? claude.model ?? null : null, spent.in, spent.out, spent.cost, id);
        return {
          id, talkId: talk.id, mode, text: answer.text, choices: answer.choices, links: answer.links, message: answer.message, views: answer.views, filter,
          asked: removed ? asked : null, readAt: tools.readAt ?? null, stale: Boolean(tools.stale), declined: Boolean(answer.declined), fixed: answer.fixed ?? null, cut: Boolean(answer.cut), notRead: Boolean(answer.notRead),
          campaignIds: [...new Set(answer.views.flatMap((v) => v.rows?.map((r) => r.id) ?? v.clashes?.flatMap((k) => k.campaigns.map((c) => c.id)) ?? v.items?.map((x) => x.id) ?? []))],
          from: answer.views.length || answer.looked.some((n) => n !== 'search_help' && TOPICS[n]) ? 'calendar' : answer.looked.includes('search_help') ? 'help' : null,
        };
      } finally {
        talk.busy = false;
      }
    },
    rate: (id, useful, reason = null) => store.run('UPDATE question SET useful = ?, reason = ? WHERE id = ?', useful === null ? null : useful ? 1 : 0, useful === false ? reason : null, id).changes > 0,
    // For the later dashboard: what people ask, what the calendar could not answer, how fast and at what cost.
    insights(days) {
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const by = (column) => Object.fromEntries(store.all(`SELECT ${column} AS k, count(*) AS n FROM question WHERE at >= ? AND ${column} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 30`, since).map((r) => [r.k, r.n]));
      return {
        days,
        ...store.get(`SELECT count(*) AS questions, count(DISTINCT talk) AS talks, coalesce(sum(useful = 1), 0) AS useful, coalesce(sum(useful = 0), 0) AS notUseful,
          coalesce(round(avg(ms)), 0) AS averageMs, coalesce(round(avg(first_ms)), 0) AS averageFirstWordsMs, coalesce(sum(cost), 0) AS costUsd FROM question WHERE at >= ?`, since),
        byOutcome: by('outcome'), byTopic: by('topic'), byPlace: by('place'), byReason: by('reason'), byDay: by('substr(at, 1, 10)'), byVersion: by('version'),
        notAnswered: store.all("SELECT words, count(*) AS times FROM question WHERE at >= ? AND (outcome IN ('missed', 'failed', 'none_found', 'cut') OR useful = 0) GROUP BY words ORDER BY times DESC, words LIMIT 50", since),
      };
    },
  };
}
