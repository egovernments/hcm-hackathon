// One question with Claude: look up, answer, check every figure, then hand it over.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCheck } from './check.js';
import { costOf } from './claude.js';
import { beforeMarks, readMarks } from './marks.js';
import { languageIn } from '../../public/parts/speak.js';
import { namesIn, TOOL_LIST } from './tools.js';
import { longDay } from './words.js';

const RULES = readFileSync(new URL('../../prompts/rules.md', import.meta.url), 'utf8');
// Which rules and look-ups an answer came from, so answers before and after a change can be compared.
export const VERSION = createHash('sha256').update(RULES).update(JSON.stringify(TOOL_LIST)).digest('hex').slice(0, 10);
const ROUNDS = 7;
const NO_NEW_ROUND_AFTER = 25000;
const LONGEST_TALK = 60000;
const DECLINED = 'I can’t help with that. I can tell you which campaigns are planned, where and when.';

const texts = (content) => content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
// Claude sends whole objects, but a look-up without any filter can arrive empty. Only short words get through.
const inputs = (input) => (input && typeof input === 'object' ? Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v]).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 200)])) : {});

// Drops the oldest questions first and always starts at something the person asked.
function latest(turns) {
  let size = 0;
  const kept = [];
  for (const turn of [...turns].reverse()) {
    size += JSON.stringify(turn).length;
    if (size > LONGEST_TALK && kept.length) break;
    kept.unshift(turn);
  }
  return kept;
}

export async function askClaude({ claude, question, page, missing, talk, tools, links, signal, onStep, onWords, spent, log }) {
  const began = Date.now();
  talk.check ??= createCheck();
  const { check } = talk;
  check.know(question);
  check.know(longDay(tools.today));
  talk.turns = latest(talk.turns);
  const note = page ? `\nThe person has this place open on the calendar: ${page}`
    // The name itself stays out: it comes from the page's address and could hold anything.
    : missing ? '\nThe person has a place open that no campaign in this calendar is in. If they mean that place, say that no campaign in this calendar is there, and do not answer for the whole calendar instead' : '';
  // The look-ups are in English, which can pull an answer in a less common language into English.
  const language = languageIn(question);
  const names = namesIn(language, tools.all.map((c) => c.type));
  const reply = language ? `This question is in ${language}. Write the whole answer in ${language}${names ? `. Campaign types are called: ${names}` : ''}` : 'Reply in the language of this question';
  const asked = { role: 'user', content: `Today is ${longDay(tools.today)} (${tools.today}).${note}\n${reply}:\n\n${question}` };
  const messages = [...talk.turns.flat(), asked];
  const turn = [asked];
  const looked = [];
  let views = [];
  // Buttons made by a look-up. Claude never writes an address itself.
  const given = [];
  let failed = 0;
  let nudged = false;
  let corrected = false;

  const finish = (raw, extra = {}) => {
    const marks = readMarks(raw, links);
    const text = check.keep(marks.text);
    const message = marks.message && !check.unconfirmed(marks.message).length ? marks.message : null;
    if (!text && !message) return null;
    // Only the final words stay in the talk, with the look-ups before them, so a follow-up knows what "the second one" is.
    talk.turns.push([...turn, { role: 'assistant', content: raw }]);
    const choices = marks.choices.filter((c) => !check.unconfirmed(c).length);
    return { ...marks, links: marks.declined ? [] : [...marks.links, ...given].slice(0, 4), text, message, choices, views: marks.declined ? [] : views.slice(0, 2), looked, notRead: failed > 0, ...extra };
  };

  for (let round = 0; round < ROUNDS; round += 1) {
    if (round && Date.now() - began > NO_NEW_ROUND_AFTER) break;
    let shown = '';
    const reply = await claude.next({
      system: RULES, tools: TOOL_LIST, messages, signal,
      onText(soFar) {
        const words = corrected ? '' : check.soFar(beforeMarks(soFar));
        if (words.length > shown.length) { shown = words; spent.first ??= Date.now() - began; onWords(words); }
      },
    });
    const u = reply.usage ?? {};
    spent.in += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    spent.out += u.output_tokens ?? 0;
    const cost = costOf(claude.model, u);
    spent.cost = cost === null ? spent.cost : (spent.cost ?? 0) + cost;

    if (reply.stop_reason === 'refusal') return { text: DECLINED, fixed: 'refused', choices: [], links: [], message: null, views: [], looked, declined: true };
    if (reply.stop_reason === 'tool_use') {
      if (shown) onWords('');
      const fresh = [];
      const results = [];
      for (const call of reply.content.filter((b) => b.type === 'tool_use')) {
        const input = inputs(call.input);
        let result;
        try {
          onStep(call.name, input);
          result = Object.hasOwn(tools.run, call.name) ? await tools.run[call.name](input) : { tell: { problem: 'There is no such look-up' } };
        } catch (error) {
          log(`look-up ${call.name} failed: ${error.stack}`);
          failed += 1;
          result = { tell: { problem: 'This could not be read just now' }, broken: true };
        }
        looked.push(call.name);
        check.know(result.tell);
        if (result.view) fresh.push(result.view);
        for (const l of result.links ?? []) if (!given.some((g) => g.url === l.url)) given.push(l);
        results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result.tell), ...(result.broken ? { is_error: true } : {}) });
      }
      if (fresh.length) views = fresh;
      messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: results });
      // Claude's private thinking belongs to this question only and is not sent again with the next one.
      turn.push({ role: 'assistant', content: reply.content.filter((b) => b.type === 'text' || b.type === 'tool_use').map(({ type, text, id, name, input }) => (type === 'text' ? { type, text } : { type, id, name, input: input ?? {} })) }, { role: 'user', content: results });
      continue;
    }
    const raw = texts(reply.content);
    if (!raw) {
      if (nudged) break;
      nudged = true;
      messages.push({ role: 'user', content: 'Reply to the person now, in words, from what you have read.' });
      continue;
    }
    if (reply.stop_reason === 'max_tokens') return finish(raw, { cut: true });
    const wrong = check.unconfirmed(raw.replace(/\[choices:[^\]]*\]/gi, ''));
    if (wrong.length && !corrected) {
      corrected = true;
      if (shown) onWords('');
      messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: `These sentences hold a figure or date that is not in what you looked up:\n${wrong.join('\n')}\nWrite the whole answer again. Use only figures and dates from the look-ups, or leave them out. Do not mention this note.` });
      continue;
    }
    const answer = finish(raw);
    if (answer) return answer;
    break;
  }
  throw new Error('Claude gave no answer that could be confirmed');
}
