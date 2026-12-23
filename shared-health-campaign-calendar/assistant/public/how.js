// "How it works": what happened with the last question, in the place of the chart. It listens to the chat and never changes it.
import { el } from './parts/dom.js';

const LOOKS = {
  calendar_overview: 'what the calendar holds', find_campaigns: 'the list of campaigns', find_clashes: 'campaigns on the same days', check_dates: 'whether the dates are free',
  find_free_days: 'free days', what_changed: 'what changed', campaign_details: 'one campaign', search_help: 'the guide',
};
const plural = (n) => `${n} ${n === 1 ? 'campaign' : 'campaigns'}`;
const and = (list) => new Intl.ListFormat('en-GB').format(list);

export function addHow({ chat, board }) {
  const row = (name, plain) => { const now = el('p', { class: 'now' }); return { now, node: el('div', {}, el('dt', { text: name }), el('dd', {}, now, el('p', { text: plain }))) }; };
  const rows = {
    ask: row('Question', 'Typed or spoken, in any language. Phone numbers and email addresses are taken out first.'),
    look: row('Read from the calendar', 'Claude picks what to look up. Our code counts the campaigns and compares the dates.'),
    write: row('Answer', 'Written only from what was read. If the calendar does not hold it, the answer says so.'),
    check: row('Check', 'A number or date that was not read from the calendar is not shown.'),
    draw: row('Picture', 'Drawn from the campaigns themselves, not by AI.'),
  };
  const set = (name, text) => { rows[name].now.textContent = text; };
  const view = el('div', { class: 'how', hidden: true }, el('dl', {}, Object.values(rows).map((r) => r.node)));
  const hide = ['#chart', '.key'].map((s) => board.querySelector(s));
  const open = el('button', { type: 'button', text: 'How it works', 'aria-expanded': 'false', onclick: () => {
    view.hidden = !view.hidden;
    hide.forEach((n) => { n.hidden = !view.hidden; });
    open.textContent = view.hidden ? 'How it works' : 'Back to the calendar';
    open.setAttribute('aria-expanded', String(!view.hidden));
    if (view.hidden) dispatchEvent(new Event('resize'));
  } });
  document.querySelector('.bar').append(open);
  board.append(view);

  chat.addEventListener('campaign-assistant:ask', (e) => {
    for (const r of Object.values(rows)) r.now.textContent = '';
    set('ask', e.detail.question);
  });
  chat.addEventListener('campaign-assistant:look', (e) => set('look', `Looked at ${LOOKS[e.detail.look] ?? 'the calendar'}${e.detail.place ? ` in ${e.detail.place}` : ''}`));
  chat.addEventListener('campaign-assistant:answer', (e) => {
    const { mode, views } = e.detail;
    if (!mode) return;
    if (mode === 'held') { set('look', 'Nothing. A rude message stops here and is not sent to Claude.'); return; }
    const used = new Map(views.flatMap((v) => v.rows ?? v.clashes?.flatMap((k) => k.campaigns) ?? []).map((c) => [c.id, c.source]));
    if (!rows.look.now.textContent) set('look', 'Nothing new was needed');
    if (used.size) rows.look.now.textContent += `: ${plural(used.size)}, from ${and([...new Set(used.values())])}`;
    set('write', mode === 'ai' ? 'Written by Claude' : 'Written without Claude, from the same data');
    set('check', 'Numbers and dates compared with what was read');
    set('draw', used.size ? `${plural(used.size)} marked on the calendar` : 'Not needed this time');
  });
}
