'use strict';
let session = null, spec = null, columns = [], busy = false;
const log = document.getElementById('log');

// All server and database text goes in as text nodes, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function say(cls, ...children) {
  const box = el('div', { className: 'msg ' + cls }, ...children);
  log.append(box);
  box.scrollIntoView({ block: 'nearest' });
  return box;
}
let scope = {};  // headers naming the tenant and campaign in use
async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...scope }, body: JSON.stringify(body) } : { headers: scope });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Something went wrong (HTTP ' + res.status + ').');
  return data;
}
// An animated bar with the time taken. The database reports no percentage, so none is shown.
function progress(label) {
  const time = el('span', { ariaHidden: 'true' }), started = Date.now();
  const bar = el('div', { className: 'bar' });
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', label);
  const box = say('', el('div', {}, label + ' ', time), bar);
  const timer = setInterval(() => {
    const seconds = Math.round((Date.now() - started) / 1000);
    time.textContent = seconds < 2 ? '' : seconds + ' s' + (seconds >= 8 ? '. Large reports can take a while.' : '');
  }, 500);
  return () => { clearInterval(timer); box.remove(); };
}
// With a label, shows the progress bar: used only while a report is generated.
async function guarded(work, label) {
  if (busy) return;
  busy = true;
  let done;
  if (label) done = progress(label);
  else { const wait = say('', 'Working…'); done = () => wait.remove(); }
  try { await work(); } catch (e) { say('', e.message); } finally { done(); busy = false; }
}
// With "move", headings can be dragged, or shifted with the arrow buttons.
function table(cols, rows, move) {
  const heading = (c, i) => {
    if (!move) return el('th', {}, c.label);
    const arrow = (text, to, name) => el('button', { type: 'button', textContent: text, title: name,
      ariaLabel: name + ': ' + c.label, disabled: to < 0 || to >= cols.length, onclick: () => move(i, to) });
    const th = el('th', { draggable: true }, el('div', {}, c.label), arrow('\u25c0', i - 1, 'Move left'), arrow('\u25b6', i + 1, 'Move right'));
    th.ondragstart = e => e.dataTransfer.setData('text/column', i);
    th.ondragover = e => e.preventDefault();
    th.ondrop = e => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/column');
      if (from !== '' && Number(from) < cols.length) move(Number(from), i);
    };
    return th;
  };
  const head = el('tr', {}, ...cols.map(heading));
  const body = rows.map(r => el('tr', {}, ...cols.map(c => el('td', {}, r[c.key] === null ? '-' : String(r[c.key])))));
  return el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...body)));
}
let datasets = {};

// The server builds the file, with the same columns, order and masking as the screen.
async function download(reportSpec, format) {
  const res = await fetch('/reports/export?format=' + format,
    { method: 'POST', headers: { 'Content-Type': 'application/json', ...scope }, body: JSON.stringify(reportSpec) });
  if (!res.ok) throw new Error('The download failed (HTTP ' + res.status + ').');
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
  const url = URL.createObjectURL(await res.blob());
  el('a', { href: url, download: name ? name[1] : 'report.' + format }).click();
  URL.revokeObjectURL(url);
}
function downloadControls(r) {
  const format = el('select', {}, el('option', { value: 'xlsx' }, 'Excel (.xlsx)'), el('option', { value: 'csv' }, 'CSV'));
  const button = el('button', { type: 'button' }, 'Download');
  button.onclick = () => guarded(() => download(r.spec, format.value));
  return el('div', {}, el('label', {}, 'Format ', format), ' ', button);
}

function showPreview(p) {
  spec = p.spec;
  columns = datasets[spec.dataset];
  const labelled = keys => keys.map(k => columns.find(c => c.key === k));
  const grid = el('div');
  const reorder = (from, to) => {
    p.spec.columns.splice(to, 0, ...p.spec.columns.splice(from, 1));
    spec = p.spec;
    draw();
  };
  const draw = () => grid.replaceChildren(table(labelled(p.spec.columns), p.sample_rows, reorder));
  draw();
  const boxes = columns.map(c => {
    const input = el('input', { type: 'checkbox', checked: spec.columns.includes(c.key) });
    input.onchange = () => guarded(async () => {
      const keys = input.checked ? [...p.spec.columns, c.key] : p.spec.columns.filter(k => k !== c.key);
      try { showPreview(await api('/reports/preview', { ...p.spec, columns: keys })); }
      catch (e) { input.checked = !input.checked; throw e; }
    });
    return el('label', {}, input, ' ' + c.label);
  });
  const generate = el('button', { type: 'button', disabled: p.too_large }, p.too_large ? 'Too large: narrow by date or area' : 'Generate report');
  generate.onclick = () => guarded(async () => showReport(await api('/reports/run', p.spec)),
    'Generating up to ' + p.estimated_rows.toLocaleString() + ' rows…');
  say('', el('div', { className: 'tag' }, 'PREVIEW: sample data, not real'),
    el('strong', {}, spec.title), el('div', {}, 'Drag a heading or use the arrows to arrange columns.'), grid,
    el('div', { className: 'cols' }, ...boxes),
    el('ul', {}, ...p.logic.map(l => el('li', {}, l))),
    el('div', {}, 'Up to ' + p.estimated_rows.toLocaleString() + ' rows.'), generate);
}
// Tick columns on or off, then run the report again in the same place.
function columnPicker(r, card) {
  const all = datasets[r.spec.dataset];
  const boxes = all.map(c => el('input', { type: 'checkbox', value: c.key, checked: r.spec.columns.includes(c.key) }));
  const apply = el('button', { type: 'button' }, 'Update report');
  const chosen = () => boxes.filter(b => b.checked).map(b => b.value);
  boxes.forEach(b => { b.onchange = () => { apply.disabled = !chosen().length; }; });
  apply.onclick = () => {
    const ticked = chosen();
    // Keep the current order; new columns go at the end.
    const keys = [...r.spec.columns.filter(k => ticked.includes(k)), ...ticked.filter(k => !r.spec.columns.includes(k))];
    guarded(async () => showReport(await api('/reports/run', { ...r.spec, columns: keys }), card()), 'Updating the report…');
  };
  return el('details', {}, el('summary', {}, 'Choose columns'),
    el('div', { className: 'cols' }, ...boxes.map((b, i) => el('label', {}, b, ' ' + all[i].label))), apply);
}
function showReport(r, replaces) {
  spec = r.spec;
  const grid = el('div');
  const reorder = (from, to) => {
    r.columns.splice(to, 0, ...r.columns.splice(from, 1));
    r.spec.columns = r.columns.map(c => c.key);  // chat and CSV follow this order
    spec = r.spec;
    draw();
  };
  const draw = () => grid.replaceChildren(table(r.columns, r.rows, reorder));
  draw();
  const card = say('', el('strong', {}, r.title), el('div', {}, r.rows.length + ' rows. Drag a heading or use the arrows to arrange columns.'), grid,
    columnPicker(r, () => card),
    downloadControls(r),
    el('details', {}, el('summary', {}, 'How this was calculated'),
      el('ul', {}, ...r.logic.map(l => el('li', {}, l))),
      el('pre', {}, r.sql), el('pre', {}, 'Parameters: ' + JSON.stringify(r.params))));
  if (replaces) replaces.replaceWith(card);
}
async function send(text) {
  say('me', text);
  await guarded(async () => {
    const r = await api('/chat', { message: text, session_id: session, current_spec: spec });
    session = r.session_id;
    if (r.type === 'preview') showPreview(r);
    else if (r.type === 'refusal') say('', r.reason);
    else say('', r.question, el('div', {}, ...r.options.map(o => {
      const b = el('button', { type: 'button' }, o);
      b.onclick = () => send(o);
      return b;
    })));
  });
}
document.getElementById('ask').onsubmit = e => {
  e.preventDefault();
  const input = document.getElementById('q');
  const text = input.value.trim();
  if (!text || busy) return;
  input.value = '';
  send(text);
};
const field = id => document.getElementById(id);
async function useCampaign(headers) {
  const previous = scope;
  scope = headers;
  try {
    const c = await api('/campaign');
    field('tenant').value = c.tenant;
    field('campaign').value = c.campaign;
    scope = { 'X-Tenant-Id': c.tenant, 'X-Campaign-Number': c.campaign };
    field('covers').textContent = c.countries.join(', ') + ' / ' + c.states.join(', ') + '. Latest cycle ' + c.latest_cycle + ', data to ' + c.last_date + '.';
    session = null; spec = null;
    log.replaceChildren();
  } catch (e) { scope = previous; throw e; }
}
// The box shows "name (number)"; only the number is sent. A typed number works too.
let campaignLabels = new Map();
const campaignNumber = text => (/\(([^()]*)\)\s*$/.exec(text)?.[1] ?? text).trim();
function showLabel() {
  const number = campaignNumber(field('campaign').value);
  if (campaignLabels.has(number)) field('campaign').value = campaignLabels.get(number);
}

// Fill the campaign choices for the tenant typed in.
async function listCampaigns(tenant) {
  const list = field('campaigns'), found = field('found');
  list.replaceChildren();
  if (!tenant) { found.textContent = ''; return; }
  found.textContent = 'Finding campaigns…';
  try {
    const res = await fetch('/campaigns', { headers: { 'X-Tenant-Id': tenant } });
    if (!res.ok) throw new Error();
    const rows = await res.json();
    if (tenant !== field('tenant').value.trim()) return;  // the tenant changed while waiting
    campaignLabels = new Map(rows.map(c => [c.campaign, c.name ? c.name + ' (' + c.campaign + ')' : c.campaign]));
    list.replaceChildren(...rows.map(c =>
      el('option', { value: campaignLabels.get(c.campaign) }, 'Cycle ' + c.latest_cycle + ', data to ' + c.last_date)));
    showLabel();
    found.textContent = rows.length
      ? rows.length + ' campaigns with delivery data. Clear the campaign box to see them all.'
      : 'No campaigns with delivery data for this tenant.';
  } catch { found.textContent = 'Could not list campaigns. You can still type the number.'; }
}
field('tenant').onchange = () => {
  field('campaign').value = '';
  listCampaigns(field('tenant').value.trim());
};
field('use').onclick = () => guarded(() => useCampaign({ 'X-Tenant-Id': field('tenant').value.trim(), 'X-Campaign-Number': campaignNumber(field('campaign').value) }).then(showLabel));
useCampaign({}).then(() => listCampaigns(field('tenant').value)).catch(e => say('', e.message));
document.getElementById('manual').onclick = () => guarded(async () =>
  showPreview(await api('/reports/preview', { title: 'Coverage by ward', columns: ['ward', 'target', 'reached', 'coverage_pct'], sort: [{ key: 'coverage_pct', dir: 'asc' }] })));
api('/datasets').then(d => { datasets = Object.fromEntries(d.map(x => [x.key, x.columns])); }).catch(e => say('', e.message));
