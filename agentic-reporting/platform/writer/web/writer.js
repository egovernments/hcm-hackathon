// The page to see a run. Everything from the server is put in as text, never as markup.
import '/shared/pickers.js';
const $ = s => document.querySelector(s), main = $('#main');
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false && x !== ''));
  return e;
};
const PEOPLE = ['national', 'state', 'state.state-2', 'district', 'district.district-2', 'analyst', 'partner'].map(x => x.split('.')).map(([role, who]) => ({ role, username: who ?? role }));
const NAME = r => r[0].toUpperCase() + r.slice(1), where = p => p.areas?.includes('*') ? 'all states' : (p.areas || []).map(a => a.split('/').at(-1)).join(', '), person = p => `${p.name}, ${p.role}, ${where(p)}`;
const DESIGN = { 'minister-brief': 'Minister brief, one page', 'district-action': 'District action report', 'campaign-review': 'End-of-campaign review', dashboard: 'Report from a dashboard' };
const STATE = { waiting: ['Waiting', 'info'], working: ['Working', 'info'], ready: ['Ready to approve', 'success'], 'needs work': ['Checks failed', 'error'], approved: ['Approved', 'success'], stopped: ['Stopped', 'error'], 'no records': ['No records', 'info'] };
const SIGNED = document.documentElement.dataset.signIn === 'token';       // the server knows who this is; nothing here may say it
let me = SIGNED ? { role: '', username: '' } : PEOPLE.find(p => p.username === localStorage.writerPerson) ?? PEOPLE[0], opts, view, feed, tab = 'text';
const say = t => { $('#say').textContent = t; clearTimeout(say.t); say.t = setTimeout(() => ($('#say').textContent = ''), 6000); };
const asMe = () => SIGNED ? {} : { 'X-Demo-Role': me.role, 'X-Demo-Person': me.username };
const api = async (path, body) => {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { ...asMe(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  const x = await r.json().catch(() => ({ error: 'The writer did not answer.' }));
  if (SIGNED && r.status === 401) location.href = '/auth/login';
  if (!r.ok) throw new Error(x.error || 'Something went wrong.');
  return x;
};
const act = async (path, body, done) => { try { const x = await api(path, body); done?.(x); follow(); } catch (e) { say(e.message); } };
const badge = s => h('span', { class: 'dg-tag badge', 'data-kind': STATE[s]?.[1] }, STATE[s]?.[0] ?? s);
const field = (label, input, hint) => h('label', { class: 'dg-field' }, h('span', { class: 'dg-label' }, label), input, hint && h('span', { class: 'dg-hint' }, hint));
const select = (name, pairs, value, on) => { const s = h('select', { class: 'dg-input', name, onchange: on }); for (const [v, t] of pairs) s.append(h('option', { value: v, selected: v === (value ?? '') }, t)); return s; };

/* ---------- the brief ---------- */
const plus = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** The dates a stored brief stands for. The server keeps a whole cycle as a cycle and one day as a day. */
function spanOf(b) {
  if (b.dates) return b.dates;
  const ps = opts?.campaigns.find(x => x.name === b.campaign)?.periods ?? [], p = ps.find(x => x.cycle === b.cycle) ?? (ps.length === 1 ? ps[0] : null), n = /^Day (\d+)$/.exec(b.day ?? '');
  if (!p || !(b.cycle || n)) return null;
  return n ? [plus(p.from, n[1] - 1), plus(p.from, n[1] - 1)] : [p.from, p.to];
}
const spanWords = b => { const s = spanOf(b); if (!s) return null; const f = (d, y) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' }); return s[0] === s[1] ? f(s[0], true) : `${f(s[0])} to ${f(s[1], true)}`; };
/** The shared date range: only days of the campaign, with its cycles and the last three days as quick choices. */
function dates(c, v) {
  const e = document.createElement('date-range'), days = c.periods.flatMap(p => { const out = []; for (let d = p.from, n = 1; d <= p.to; d = plus(d, 1), n++) out.push({ date: d, group: p.cycle, note: `day ${n}` }); return out; });
  const last = c.periods.at(-1).to, ok = v.dates && days.some(d => d.date >= v.dates[0] && d.date <= v.dates[1]);
  Object.assign(e, { label: 'Which days?', words: { all: 'Whole campaign' }, days, choices: [...(c.periods.length > 1 ? c.periods.map(p => ({ label: p.cycle, from: p.from, to: p.to })) : []), { label: 'Last 3 days', from: plus(last, -2), to: last }], value: ok ? { from: v.dates[0], to: v.dates[1] } : null });
  return h('div', { class: 'when' }, e, h('p', { class: 'dg-hint' }, opts.reader.startsWith('partner') ? 'Partner figures are known for whole cycles only. Days inside one cycle show that whole cycle; other dates show the whole campaign.' : 'What is known only for a whole cycle, such as supplies, shows the cycle that holds the last day.'));
}
function briefForm(b, send, label) {
  const f = h('form', { class: 'dg-card' }), box = h('div', { class: 'dg-filters' });
  const val = () => { const d = Object.fromEntries(new FormData(f)), v = f.querySelector('date-range')?.value; delete d.audience; d.area ||= null; d.dates = v ? [v.from, v.to] : null; return d; };
  const draw = v => {
    const c = opts.campaigns.find(x => x.name === v.campaign) ?? opts.campaigns[0];
    if (v.area && !c.areas.includes(v.area)) v.area = null;
    const again = () => draw(val());
    box.replaceChildren(...[
      field('Reader', select('for', opts.readers.map(p => [p.username, person(p)]), opts.reader, async e => { const v = val(); try { opts = await api('options?for=' + e.target.value); draw(v); } catch (x) { say(x.message); } }), opts.reader.startsWith('partner') ? 'A partner version has fewer parts: nothing below district level, and some figures are not shown.' : 'The report holds only what this person may see'),
      field('Kind of report', b.source ? h('input', { class: 'dg-input', value: DESIGN.dashboard, disabled: true }) : select('design', Object.entries(DESIGN).filter(([k]) => k !== 'dashboard' && !(k === 'district-action' && opts.reader.startsWith('partner'))), v.design, again)),
      field('Campaign', select('campaign', opts.campaigns.map(x => [x.name, x.name]), c.name, again)),
      field('District', select('area', [['', v.design === 'district-action' ? 'Choose a district' : 'All districts'], ...c.areas.map(x => [x, x])], v.area, again)),
      c.periods.length > 0 && dates(c, v),
      field('Language', select('language', [['en', 'English'], ['fr', 'French, needs a native check']], v.language)),
      field('Length', select('length', [['short', 'Short'], ['standard', 'Standard'], ['full', 'Full']], v.length)),
      field('What it should help decide', h('input', { class: 'dg-input', name: 'purpose', maxlength: 600, value: v.purpose || '' }), 'Only used if you ask for better wording later'),
    ].filter(Boolean));
  };
  draw({ design: 'minister-brief', audience: 'internal', language: 'en', length: 'standard', ...b, dates: spanOf(b) });
  f.append(h('h2', { class: 'dg-h2' }, label === 'Write' ? 'Write a report' : 'Change the brief'), box,
    h('p', { class: 'quiet' }, 'Fixed rules write the text. When it is done you can ask for better wording, and you decide on every sentence.'),
    h('div', { class: 'dg-row' }, h('button', { class: label === 'Write' ? 'dg-btn dg-btn-primary' : 'dg-btn' }, label)));
  f.addEventListener('submit', async e => { e.preventDefault(); const { for: reader, ...brief } = val(); try { await send(brief, reader); } catch (x) { say(x.message); } });
  return f;
}

/* ---------- the first page ---------- */
async function home() {
  document.title = 'Report writer';
  main.replaceChildren(h('h1', { class: 'dg-title' }, 'Report writer'), h('p', { class: 'dg-lead' }, 'Turns campaign figures into a document. Every figure is tied to its source, every sentence is held against the figures, and a person approves the result.'));
  try { opts = await api('options'); if (SIGNED) whoIs(opts.you); } catch (e) { main.append(h('div', { class: 'dg-alert', 'data-kind': 'error' }, h('strong', {}, 'The figures can’t be read'), h('p', {}, e.message))); return; }
  const go = async (body) => { const r = await api('runs', body); location.hash = r.id; };
  const { runs } = await api('runs');
  main.append(briefForm({}, (brief, reader) => go({ brief, for: reader }), 'Write'),
    h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, 'Latest runs'), runs.length ? h('div', { class: 'dg-table-wrap' }, h('table', { class: 'dg-table dg-table-dense runs' }, h('thead', {}, h('tr', {}, ['Report', 'Kind', 'Pages', 'State'].map(t => h('th', {}, t)))),
      h('tbody', {}, runs.map((r, i) => h('tr', { hidden: i >= 20 }, h('td', {}, h('a', { href: '#' + r.id }, r.title || [r.campaign, r.area].filter(Boolean).join(', '))), h('td', {}, DESIGN[r.design] + (r.language === 'fr' ? ', French' : '') + (r.audience === 'partner' ? ', partner version' : '')), h('td', {}, r.pages ?? '–'), h('td', {}, badge(r.state))))))) : h('p', { class: 'quiet' }, 'None yet.'),
      runs.length > 20 && h('button', { type: 'button', class: 'dg-btn', onclick: e => { document.querySelectorAll('.runs tr[hidden]').forEach(x => { x.hidden = false; }); e.currentTarget.remove(); } }, `Show all ${runs.length}`)));
}

/* ---------- one run ---------- */
const factChip = f => h('button', { type: 'button', class: 'fact', title: f.formula, onclick: e => { const n = e.currentTarget.parentElement.parentElement, old = n.querySelector('.why'); old?.remove(); if (old?.dataset.id !== f.id) n.append(h('p', { class: 'quiet why', 'data-id': f.id }, h('b', {}, `${f.shown}: ${f.label}`), f.place && `, ${f.place}`, f.period && `, ${f.period}`, '. ', f.formula && `Counted as ${f.formula}. `, `Here ${f.how}. `, h('a', { class: 'dg-link', href: `/api/runs/${view.id}/facts/${encodeURIComponent(f.id)}`, target: '_blank', rel: 'noopener' }, 'The question asked'))); } }, h("b", {}, f.shown), " " + f.label + (f.place && f.place !== view.brief.campaign ? ", " + f.place : ""));
const canEdit = () => !['working', 'waiting'].includes(view.state) && !(me.role === 'partner' && view.author?.username !== me.username);

function sentence(s) {
  const li = h('li', {});
  const show = () => li.replaceChildren(...[
    h('div', { class: 'line' }, h('p', { class: 'sentence' }, s.text), canEdit() && h('div', { class: 'dg-row' }, s.by === 'person' && s.before && h('button', { class: 'dg-btn dg-btn-text dg-btn-small', onclick: () => act(`runs/${view.id}/sentences/${s.id}`, { restore: true }) }, 'Set back'), h('button', { class: 'dg-btn dg-btn-text dg-btn-small', 'aria-label': 'Edit: ' + s.text, onclick: edit }, 'Edit'))),
    s.not_checked && h('p', {}, h('span', { class: 'dg-tag', 'data-kind': 'warning' }, 'Not checked')),
    s.by !== 'rules' && h('p', { class: 'quiet' }, s.from ? `New wording by ${s.from}, taken by ${s.who}.` : 'Changed by a person.', s.before && ` Before: “${s.before}”`),
    ...(s.not_checked ? [h('details', {}, h('summary', {}, 'What the checker could not confirm'), s.failures.map(f => h('p', { class: 'advice' }, f.why)))] : s.failures.map(f => h('p', { class: f.severity === 'fail' ? 'wrong' : 'advice' }, f.why, f.suggestion && ' ' + f.suggestion))),
    s.facts.length > 0 && h('div', { class: 'facts' }, s.facts.map(factChip)),
  ].filter(Boolean));
  const edit = () => {
    const t = h('textarea', { class: 'dg-input', 'aria-label': 'Sentence' }); t.value = s.text;
    li.replaceChildren(t, h('p', { class: 'quiet' }, 'Type figures as they are printed. What the checker can’t confirm is marked “Not checked” in the report. A figure that contradicts the data is stopped.'), h('div', { class: 'dg-row' }, h('button', { class: 'dg-btn dg-btn-small', onclick: () => act(`runs/${view.id}/sentences/${s.id}`, { text: t.value }, x => x.untied?.length && say(`No figure of this report matches ${x.untied.join(', ')}.`)) }, 'Save and check'), h('button', { class: 'dg-btn dg-btn-text dg-btn-small', onclick: show }, 'Cancel')));
    t.focus();
  };
  show(); return li;
}

const TONE = { bad: ['Needs attention', 'error'], warn: ['Worth checking', 'warning'], good: ['Went well', 'success'], info: ['For information', 'info'] };
const finding = f => h('li', {}, h('div', { class: 'line' }, h('p', { class: 'sentence' }, f.text),
  h('div', { class: 'dg-row' }, h('span', { class: 'dg-tag', 'data-kind': TONE[f.tone][1] }, TONE[f.tone][0]), f.pinned && h('span', { class: 'dg-tag' }, 'Pinned'), f.dropped && h('span', { class: 'dg-tag' }, 'Left out'), !f.used && !f.dropped && h('span', { class: 'dg-tag dg-tag-quiet' }, 'Not in the text'))),
  h('p', { class: 'quiet' }, 'Why it was picked: ', f.rule), h('div', { class: 'facts' }, f.facts.map(factChip)),
  f.evidence && h('details', {}, h('summary', {}, 'The figures it comes from'), h('div', { class: 'dg-table-wrap' }, h('table', { class: 'dg-table dg-table-dense' }, h('thead', {}, h('tr', {}, h('th', {}, ''), f.evidence.columns.map(c => h('th', { class: 'num' }, c)))), h('tbody', {}, f.evidence.rows.map(r => h('tr', { class: r.on && 'on' }, h('td', {}, r.name), r.cells.map(c => h('td', { class: 'num' }, c))))))), f.evidence.more > 0 && h('p', { class: 'quiet' }, `${f.evidence.more} more rows are not shown.`)),
  canEdit() && h('div', { class: 'dg-row' }, f.pinned || f.dropped ? h('button', { class: 'dg-btn dg-btn-small', onclick: () => act(`runs/${view.id}/findings/${f.id}`, { how: 'clear' }) }, 'Set back') : [h('button', { class: 'dg-btn dg-btn-small', onclick: () => act(`runs/${view.id}/findings/${f.id}`, { how: 'pin' }) }, 'Pin'), f.id !== 'overall' && h('button', { class: 'dg-btn dg-btn-small', onclick: () => act(`runs/${view.id}/findings/${f.id}`, { how: 'drop' }) }, 'Leave out')]));

function checks(v) {
  const L = v.layout || {}, out = [];
  if (v.score) out.push(h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, `Score: ${v.score.total} of ${v.score.of}`), h('p', { class: 'quiet' }, v.score.stop.length ? `Stopped whatever the score: ${v.score.stop.join(', ')}.` : 'Worked out by rules. 16 or more: a person may send it.'), v.score.faults.map(x => h('p', { class: 'advice' }, x)), h('div', { class: 'dg-table-wrap' }, h('table', { class: 'dg-table dg-table-dense' }, h('tbody', {}, v.score.checks.map(c => h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, `${c.points}/2`), h('td', {}, c.why)))))), h('p', { class: 'quiet' }, `Rules can’t judge ${v.score.not_judged.join(', ')}. Please read it for that.`)));
  const bad = v.failures.filter(f => f.severity === 'fail'), soft = v.failures.filter(f => f.severity !== 'fail' && !v.parts.some(p => p.sentences.some(s => s.not_checked && s.id === f.where)));
  out.push(h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, 'Words and figures'), h('p', { class: 'sentence' }, v.checked ? `${v.checked.asked_again} figures asked again or worked out again. ` + (v.checked.second_reader ? (v.checked.using ? `The checker confirmed ${v.checked.confirmed} of the ${v.checked.using} sentences that use them.` : '') : 'The app’s own checker reads English only, so these sentences were read once and none is counted as confirmed.') : ''),
    ...bad.map(f => h('p', { class: 'wrong' }, f.why, ' ', f.suggestion)), ...soft.map(f => h('p', { class: 'advice' }, f.why)), v.problems.length > 0 && h('details', {}, h('summary', {}, `${v.problems.length} remarks about the data`), h('ul', {}, v.problems.map(p => h('li', {}, p.detail)))), v.unsure?.length > 0 && h('p', { class: 'quiet' }, `${v.unsure.length} standard sentences use words the app’s checker has no rule for. They are fixed patterns filled from figures. They are listed under Approve.`)));
  if (L.tries) out.push(h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, 'Pages'), h('p', { class: 'sentence' }, `${L.pages} pages, drawn ${L.tries.length} times.`), h('ol', {}, L.tries.map(t => h('li', {}, t.problems.length ? t.problems.map(p => p.why).join(' ') : 'Nothing wrong.', t.changed && ` ${t.changed}`))), L.problems.filter(p => p.severity === 'fail').map(p => h('p', { class: 'wrong' }, p.why)),
    v.opinion && h('p', { class: 'quiet' }, v.opinion.problem ? `A model could not look at the pages: ${v.opinion.problem}` : v.opinion.remarks.length ? 'A model looked at the pages too. Its remarks are advice and may be wrong:' : 'A model looked at the pages too and had no remarks.'), v.opinion?.remarks.map(r => h('p', { class: 'advice' }, `Page ${r.page}, ${r.where}: ${r.problem}`))));
  out.push(h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, 'Steps'), h('ol', { class: 'steps-log' }, v.steps.map((s, i) => h('li', {}, h('span', {}, i + 1), h('b', {}, s.step), h('span', { class: 'res' }, s.result), h('span', { class: 'quiet' }, `${s.seconds} s`)))), v.history?.length > 0 && h('details', {}, h('summary', {}, 'What people changed'), h('ul', {}, v.history.map(x => h('li', {}, `${x.at.slice(0, 16).replace('T', ' ')}, ${x.who}: ${x.what}`))))));
  return out;
}

async function getWord(e) {
  const b = e.currentTarget; b.disabled = true;
  try {
    const r = await fetch(`/api/runs/${view.id}/word`, { headers: asMe() });
    if (!r.ok) throw new Error((await r.json()).error);
    const a = h('a', { href: URL.createObjectURL(await r.blob()), download: /filename="([^"]+)"/.exec(r.headers.get('content-disposition'))?.[1] ?? 'report.docx' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000);
  } catch (x) { say(x.message); }
  b.disabled = false;
}

/* Better wording: old and new side by side. Nothing changes until a person takes it. */
function wording(v) {
  const o = v.offers, m = opts?.model, can = canEdit() && ['ready', 'needs work'].includes(v.state), n = o?.offers.length ?? 0;
  const ask = label => can && m && h('button', { class: 'dg-btn' + (n ? '' : ' dg-btn-primary'), onclick: () => { tab = 'offers'; act(`runs/${v.id}/improve`, {}); } }, label);
  const f = h('form', { onsubmit: e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)), pick = k => Object.keys(d).filter(i => d[i] === k), go = { take: pick('take'), refuse: pick('refuse') }; if (!go.take.length && !go.refuse.length) return say('Choose at least one sentence.'); tab = go.take.length ? 'text' : 'offers'; api(`runs/${v.id}/offers`, go).then(x => (x.checking ? follow() : load())).catch(x => say(x.message)); } });
  const all = k => f.querySelectorAll(`input[value="${k}"]`).forEach(i => (i.checked = true));
  if (n) f.append(h('div', { class: 'dg-row' }, h('button', { type: 'button', class: 'dg-btn dg-btn-small', onclick: () => all('take') }, 'Take all'), h('button', { type: 'button', class: 'dg-btn dg-btn-small', onclick: () => all('refuse') }, 'Refuse all')),
    h('ul', { class: 'list' }, o.offers.map(x => h('li', {}, h('div', { class: 'pair' }, h('div', {}, h('b', { class: 'quiet' }, 'Now'), h('p', { class: 'sentence' }, x.before)), h('div', {}, h('b', { class: 'quiet' }, 'Offered'), h('p', { class: 'sentence' }, x.text))),
      can && h('div', { class: 'dg-row', role: 'radiogroup', 'aria-label': 'Your choice for: ' + x.before }, [['take', 'Take the new words'], ['refuse', 'Keep it as it is']].map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: x.id, value: k }), h('span', {}, t))))))),
    can && h('div', { class: 'dg-row' }, h('button', { class: 'dg-btn dg-btn-primary' }, 'Save my choices')));
  return h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h2' }, 'Better wording'),
    !m ? h('p', {}, 'No model is switched on here.') : h('p', { class: 'quiet' }, `${m.name.replace(/^claude-(\w)(\w*)-(\d)-(\d)$/, (_, a, b, x, y) => `Claude ${a.toUpperCase()}${b} ${x}.${y}`)} can offer better words for each sentence. It never supplies a number, every offer has passed the checks, and you decide. It takes a minute or two. $${m.spent.toFixed(2)} of today’s $${m.daily.toFixed(2)} is spent.`),
    o?.why && h('p', { class: 'advice' }, o.why), o && !n && !o.why && h('p', {}, 'No offers are left to decide on.'),
    n > 0 && f, o?.rejected.length > 0 && h('details', {}, h('summary', {}, `${o.rejected.length} offers failed a check at first`), h('ul', { class: 'list' }, o.rejected.map(r => h('li', {}, h('p', { class: 'sentence' }, r.text), h('p', { class: 'quiet' }, r.why.join(' ')))))),
    h('div', {}, ask(o ? 'Ask again' : 'Improve the wording')));
}

/** What the approver reads first: every sentence no checker confirmed. */
function toRead(v) {
  const all = v.parts.flatMap(p => p.sentences), ls = (v.to_read ?? []).map(id => all.find(s => s.id === id)).filter(Boolean), c = v.checked ?? {};
  if (!v.to_read) return h('p', { class: 'advice' }, 'Please read every sentence first. Approving means you have.');   // a report from before this list existed
  if (!c.second_reader) return h('p', { class: 'advice' }, 'The second checker reads English only, so please read every sentence. Approving means you have.');
  if (!ls.length) return h('p', { class: 'quiet' }, `The checker confirmed all ${c.using} sentences that use figures or names.`);
  return h('div', { class: 'advice' }, h('p', {}, `The checker could not confirm ${ls.length === 1 ? 'this sentence. Please read it' : `these ${ls.length} sentences. Please read them`} yourself first. Approving means you have. It confirmed ${c.confirmed} others.`),
    h('ul', {}, ls.map(s => h('li', {}, s.text, s.not_checked && ' (Not checked: written by a person)'))));
}
function approveBar(v) {
  const may = opts.approvers[v.brief.audience]?.includes(me.role);
  if (v.approved) return h('div', { class: 'dg-alert', 'data-kind': 'success' }, h('strong', {}, `Approved by ${v.approved.by}`), h('p', {}, 'Any change makes it a draft again. Nothing has been sent. Names and roles are test only.'));
  if (v.state === 'needs work') return h('div', { class: 'dg-alert', 'data-kind': 'error' }, h('strong', {}, 'Some checks failed, so this can’t be approved'), h('p', {}, 'The failed sentences are marked below. The other reasons are under Checks.'));
  if (v.state !== 'ready') return null;
  if (!may) return h('div', { class: 'dg-alert' }, h('strong', {}, 'Ready'), h('p', {}, `The ${me.role} role can’t approve ${v.brief.audience === 'partner' ? 'a partner version' : 'reports'}.`));
  return h('form', { class: 'dg-card', onsubmit: async e => { e.preventDefault(); const b = e.submitter; b.disabled = true; try { await api(`runs/${v.id}/approve`, {}); await load(); main.focus(); } catch (x) { say(x.message); b.disabled = false; } } }, h('h2', { class: 'dg-h2' }, 'Approve'), h('p', { class: 'sentence' }, `Read the pages first. ${me.name ?? 'Your name'} goes in the footer. Nothing is sent from here.`), toRead(v), h('div', { class: 'dg-row' }, h('button', { class: 'dg-btn dg-btn-primary' }, 'Approve this version')));
}

function draw() {
  const v = view, b = v.brief;
  document.title = (v.title || 'Report') + ' · Report writer';
  const tabs = [['text', 'Text'], ...(canEdit() && v.state !== 'approved' ? [['offers', `Better wording${v.offers?.offers.length ? ` (${v.offers.offers.length})` : ''}`]] : []), ['findings', `Findings (${v.findings?.length ?? 0})`], ['checks', 'Checks'], ['brief', 'Brief']];
  const panel = h('div', { role: 'tabpanel', class: 'dg-main', style: 'padding:0' });
  const fill = () => { panel.replaceChildren(...({ offers: () => [wording(v)], text: () => v.parts.map(p => h('section', { class: 'dg-card' }, h('h2', { class: 'dg-h3' }, p.name), h('ul', { class: 'list' }, p.sentences.map(sentence)))), findings: () => [h('section', { class: 'dg-card' }, h('ul', { class: 'list' }, v.findings.map(finding)))], checks: () => checks(v), brief: () => [canEdit() ? briefForm(b, (x, reader) => api(`runs/${v.id}/brief`, { ...x, for: reader }).then(follow), 'Write it again') : h('p', {}, 'The brief can’t be changed now.')] })[tab]().filter(Boolean)); };
  const bar = h('div', { class: 'dg-tabs', role: 'tablist' }, tabs.map(([k, t]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: e => { tab = k; for (const x of bar.children) x.setAttribute('aria-selected', String(x === e.currentTarget)); fill(); } }, t)));
  main.replaceChildren(...[h('nav', { class: 'dg-crumbs', 'aria-label': 'You are here' }, h('ol', {}, h('li', {}, h('a', { href: '#' }, 'Report writer')), h('li', { 'aria-current': 'page' }, DESIGN[b.design]))),
    h('div', { class: 'line' }, h('h1', { class: 'dg-title' }, v.title || 'Writing…'), h('div', { class: 'dg-row' }, badge(v.state), v.version > 0 && h('a', { class: 'dg-btn', href: `/api/runs/${v.id}/pdf`, target: '_blank', rel: 'noopener' }, 'Open the PDF'), opts?.word && v.version > 0 && v.state !== 'no records' && h('button', { class: 'dg-btn', onclick: getWord }, 'Download Word'))),
    h('p', { class: 'quiet' }, [[b.campaign, b.area, b.cycle, spanWords(b)].filter(Boolean).join(', '), v.reader && `For ${person(v.reader)}`, b.audience === 'partner' ? 'Partner version' : 'Internal version', b.language === 'fr' ? 'French, needs a native check' : null, v.data_to && `Data up to ${new Date(v.data_to + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`, v.facts && `${v.facts} figures`].filter(Boolean).join(' · ')),
    v.problem && h('div', { class: 'dg-alert', 'data-kind': 'error' }, h('strong', {}, 'The run stopped'), h('p', {}, v.problem), h('div', {}, h('button', { class: 'dg-btn dg-btn-small', onclick: () => act(`runs/${v.id}/brief`, { language: b.language }) }, 'Try again'))),
    v.state === 'no records' && h('section', { class: 'dg-card' }, h('p', { class: 'sentence' }, v.notice.last || 'It is not known when the last records came in.'), h('p', { class: 'quiet' }, 'No document was made, because there is nothing to report. Records can still arrive when phones sync.'), canEdit() && h('div', {}, h('button', { class: 'dg-btn', onclick: () => act(`runs/${v.id}/brief`, { language: b.language }) }, 'Look again'))),
    v.state === 'no records' && canEdit() && briefForm(b, (x, reader) => api(`runs/${v.id}/brief`, { ...x, for: reader }).then(follow), 'Write it again'),
    v.parts && h('div', { class: 'split' }, h('div', { class: 'dg-main', style: 'padding:0' }, approveBar(v), bar, panel), h('div', { class: 'pages', tabindex: 0, 'aria-label': 'Pages' }, Array.from({ length: v.pages || 0 }, (_, i) => h('figure', {}, h('img', { src: `/api/runs/${v.id}/pages/${i + 1}.png?v=${v.version}`, alt: `Page ${i + 1} of the PDF`, loading: i ? 'lazy' : 'eager' }), h('figcaption', {}, `Page ${i + 1} of ${v.pages}`)))))].filter(Boolean));
  if (v.parts) fill();
}
const choices = async () => { opts = await api('options?for=' + (view.reader?.username ?? '')).catch(() => api('options')); SIGNED ? whoIs(opts.you) : me.name = opts.you.name; };
async function load() { view = await api('runs/' + location.hash.slice(1)); await choices(); draw(); }

const STEP = { gather: 'Gather figures', find: 'Find what matters', outline: 'Plan the parts', write: 'Write', check: 'Check', 'lay out': 'Lay out and look' };
async function follow() {
  feed?.close(); const id = location.hash.slice(1);
  const log = h('ol', { class: 'steps-log' }), seen = {};
  main.replaceChildren(h('h1', { class: 'dg-title' }, 'Writing the report'), h('section', { class: 'dg-card' }, log));
  const row = (s, t, r) => { seen[s] ??= log.appendChild(h('li', {})); seen[s].replaceChildren(h('span', {}, t ? '✓' : '…'), h('b', {}, STEP[s] ?? s), h('span', { class: 'res' }, r ?? 'Working'), h('span', { class: 'quiet' }, t ? `${t} s` : '')); };
  feed = new EventSource(`/api/runs/${id}/events`);
  feed.addEventListener('step', e => { const x = JSON.parse(e.data); row(x.step, x.state === 'done' ? x.seconds : 0, x.result); });
  feed.addEventListener('end', async () => { feed.close(); if (location.hash.slice(1) === id) { await load().catch(e => say(e.message)); main.focus({ preventScroll: true }); } });
  feed.onerror = () => { if (feed.readyState === 2) say('The connection broke. Reload the page.'); };
}
async function route() {
  feed?.close(); say('');
  const id = location.hash.slice(1);
  try {
    if (!/^[0-9a-f]{12}$/.test(id)) return await home();
    view = await api('runs/' + id);
    await choices();
    ['working', 'waiting'].includes(view.state) ? follow() : draw();
  } catch (e) { main.replaceChildren(h('h1', { class: 'dg-title' }, 'This can’t be shown'), h('p', {}, e.message), h('p', {}, h('a', { class: 'dg-link', href: '#' }, 'Back to all reports'))); }
}
const be = p => { me = p; localStorage.writerPerson = p.username; document.cookie = `writer_as=${p.role}.${p.username}; path=/; samesite=strict`; opts = null; };        // the cookie is for pictures and the PDF link
const whoIs = p => { me = p; $('.who').replaceChildren(h('span', { class: 'dg-wide-only' }, person(p)), h('a', { class: 'dg-link', href: '/auth/logout' }, 'Sign out')); };
if (SIGNED) $('.who').replaceChildren(); else {
for (const p of PEOPLE) $('#role').append(h('option', { value: p.username, selected: p.username === me.username }, NAME(p.username)));
$('#role').addEventListener('change', e => { be(PEOPLE.find(p => p.username === e.target.value)); route(); });
be(me);
}
addEventListener('hashchange', () => { tab = 'text'; route(); });
route();
