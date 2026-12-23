import { saveCampaign } from '../src/campaigns.js';
import { openStore } from '../src/store.js';
import { start } from '../src/main.js';

const N = 'Nigeria';
// Today in these tests is 22 December 2026. The answers below were worked out by hand from this list.
export const TODAY = '2026-12-22';
export const LIST = [
  { source: 'hcm', externalId: 'C1', name: 'Bednets Plateau', type: 'BEDNET', start: '2027-01-10', end: '2027-01-20', areas: [{ district: 'Kanam', region: 'Plateau', country: N }, { district: 'Wase', region: 'Plateau', country: N, start: '2027-01-15', end: '2027-01-20' }] },
  { source: 'DHIS2', externalId: 'D1', name: 'Vitamin A week', type: 'VITAMIN-A', organisation: 'State health ministry', start: '2027-01-18', end: '2027-01-23', areas: [{ district: 'Kanam', region: 'Plateau', country: N }] },
  { source: 'Paper plan', externalId: 'P1', name: 'Polio house to house', type: 'POLIO', organisation: 'Partner NGO', start: '2026-12-19', end: '2026-12-26', areas: [{ district: 'Toro', region: 'Bauchi', country: N }] },
  { source: 'DHIS2', externalId: 'D2', name: 'Polio round Gaza', type: 'POLIO', organisation: 'Provincial health office', start: '2027-01-05', end: '2027-01-09', areas: [{ district: 'Chibuto', region: 'Gaza', country: 'Mozambique' }] },
  { source: 'hcm', externalId: 'C2', name: 'SMC cycle 4', type: 'SMC', start: '2026-10-01', end: '2026-10-05', areas: [{ district: 'Kanam', region: 'Plateau', country: N }] },
];
export function filledStore(list = LIST) {
  const store = openStore(':memory:');
  list.forEach((c) => saveCampaign(store, structuredClone(c), 'test'));
  return store;
}
// Stands in for Claude: plays back replies in order and keeps what it was sent.
export function script(...replies) {
  const calls = [];
  return {
    model: 'claude-haiku-5-5', calls,
    async next({ messages, signal, onText, system, tools }) {
      calls.push({ messages: structuredClone(messages), system, tools });
      const r = replies.shift();
      if (r === undefined) throw new Error('no reply left');
      if (r instanceof Error) throw r;
      if (typeof r === 'function') return r({ signal, onText });
      const text = typeof r === 'string' ? r : r.text;
      if (text) for (let i = 7; i < text.length + 7; i += 7) onText(text.slice(0, i));
      const content = [...(r.thinking ? [{ type: 'thinking', thinking: '', signature: 'x' }] : []), ...(text ? [{ type: 'text', text }] : []), ...(r.use ?? []).map(([name, input], i) => ({ type: 'tool_use', id: `t${calls.length}${i}`, name, input }))];
      return { content, stop_reason: r.stop ?? (r.use ? 'tool_use' : 'end_turn'), usage: { input_tokens: 1000, output_tokens: 100 } };
    },
  };
}
export async function up(claude, env = {}, list = LIST, mail) {
  const app = start({ PORT: '0', ASSISTANT_DB_FILE: ':memory:', ASSISTANT_TODAY: TODAY, ...env }, { claude, mail, quiet: true });
  list.forEach((c) => saveCampaign(app.store, structuredClone(c), 'test'));
  if (!app.server.listening) await new Promise((r) => app.server.once('listening', r));
  const base = `http://127.0.0.1:${app.server.address().port}/assistant/v1`;
  const ask = async (question, extra = {}) => {
    const res = await fetch(`${base}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, ...extra }) });
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    return { status: res.status, lines, words: lines.filter((l) => 'words' in l).map((l) => l.words), answer: lines.at(-1).answer, error: lines.at(-1).error };
  };
  return { ...app, base, ask };
}
