// ui.js: screens for the integrated campaigns prototype. All rules live in rules.js.
import * as R from './rules.js';

const { COL, STRATEGY, DAY, dn, isoOf, isLive, liveServices, statusOf, pathOf, unitUnder } = R;

const KEY = 'ic-proto-v8';
// Public OpenStreetMap tiles are not for production. null = country outlines only.
const MAP_TILE_URL = null;
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const ACTORS = {
  field: { name: 'Field worker', pickWorker: true, villages: ['A', 'B'], intro: 'You record households in your villages, and make household visits for the diseases you are trained for.', desc: 'Field worker. Records households and visits in your villages, and sees only those villages. Visits are recorded against the worker record you choose at entry.', can: { cal: 'none', enum: 'full', review: 'none', del: 'own', cov: 'none', pay: 'none' } },
  sup: { name: 'Data Quality Supervisor', central: true, intro: 'You check flagged households and keep the household list clean.', desc: 'Data Quality Supervisor. Approves or rejects flagged households and can see enumeration and delivery.', can: { cal: 'view', enum: 'view', review: 'full', del: 'view', cov: 'view', pay: 'view', cdu: 'none' } },
  plan: { name: 'Programme Manager (SMC)', programme: 'smc', intro: 'You lead campaigns for your programme. Other programmes ask the CDU to add their services to them.', desc: 'Programme Manager (SMC). Publishes campaigns it leads. Joins to them are decided by the CDU.', can: { cal: 'full', join: 'full', enum: 'none', review: 'none', del: 'none', cov: 'view', pay: 'none' } },
  stock: { name: 'Stock Keeper', central: true, intro: 'You receive commodities at the focal store and issue them to delivery teams. Each dose is issued from stock.', desc: 'Stock Keeper. Receives commodities at the store, issues them to delivery teams, and records what is returned. Does not record training.', can: { cal: 'view', enum: 'none', review: 'none', del: 'view', cov: 'view', pay: 'none', cdu: 'view', stock: 'full' } },
  train: { name: 'Training Coordinator', central: true, intro: 'You record training for campaign workers. A worker is cleared for a disease once its training has ended.', desc: 'Training Coordinator. Records training and clears workers for each disease. Does not handle stock.', can: { cal: 'view', enum: 'none', review: 'none', del: 'view', cov: 'view', pay: 'none', cdu: 'view', train: 'full' } },
  prog: { name: 'Programme manager (Polio)', programme: 'polio', intro: 'You publish campaigns for Polio, see which services join them, and track coverage.', desc: 'Programme manager for Polio. Publishes Polio campaigns, asks to add Polio to others, and sees coverage.', can: { cal: 'full', join: 'full', enum: 'none', review: 'none', del: 'none', cov: 'full', pay: 'none' } },
  cdu: { name: 'Campaign Delivery Unit (central)', central: true, intro: 'You see every campaign and every added service across all diseases, and the delivery queue. You accept or decline joins and record geography splits.', desc: 'Central. Sees all diseases: campaigns, the delivery queue, recruitment, coverage and payments. Accepts or declines joins and records geography splits.', can: { cal: 'view', enum: 'view', review: 'none', del: 'view', cov: 'view', pay: 'view', cdu: 'full', stock: 'view' } },
  bnprog: { name: 'Programme manager (Bednets)', programme: 'bednets', intro: 'You publish campaigns for Bednets, see which services join them, and track bednet coverage.', desc: 'Programme manager for Bednets. Publishes Bednets campaigns, asks to add Bednets to others, and sees coverage.', can: { cal: 'full', join: 'full', enum: 'none', review: 'none', del: 'none', cov: 'full', pay: 'none' } }
};
const ORDER = Object.keys(ACTORS);
const TIP = {
  cal: 'Calendar: every campaign across all diseases, by day, with a map of where they run.',
  home: 'Your starting point: what your role does next.',
  central: 'Every campaign, programme and disease across the district, plus the delivery queue.',
  cov: 'Coverage: which households and members have been reached, by programme or across diseases.',
  pay: 'Payments: what each worker is owed for doses and registrations.',
  enum: 'Record a household in a village. Possible duplicates are flagged.',
  review: 'Flagged households waiting for a Data Quality Supervisor decision.',
  del: 'Visit: one household visit that records doses and registrations for every disease the worker is trained for, under live campaigns.'
};
const INTRO_STEPS = [['1. Publish', 'A lead programme publishes a campaign with its villages, dates and delivery plan.'], ['2. Add services', 'Other programmes add their services to it on the shared dates, before the opt-in cut-off.'], ['3. Deliver', 'Workers make visits and record doses and registrations across diseases.'], ['4. Measure', 'Coverage and payments follow from the records.']];

// ---- State and storage ----
const DataSource = {
  read() { try { const x = JSON.parse(localStorage.getItem(KEY)); if (x) { if (!x.log) x.log = []; if (!x.visits) x.visits = []; return x; } } catch (e) {} return null; },
  write(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} },
  reset() { try { localStorage.removeItem(KEY); } catch (e) {} }
};
let S = DataSource.read() || R.seed();
let ACT = 'cdu', TAB = 'entry';
let fGeo = '', fType = '', covV = 'ind', covSel = 'all', paySel = 'all';
let calY = 2027, calM = 0, calF = 'all', calView = 'cal', calArea = true;
let calLeaf = null, calPins = null, calHH = null, covLeaf = null, covLayer = null, covFitted = false;
const RS = dn('2027-01-01'), RL = dn('2027-03-31') - RS + 1;
const pos = d => Math.min(100, Math.max(0, (d - RS) / RL * 100));

const save = () => DataSource.write(S);
// Apply a rules result. Returns the error text, or null.
function act(res) {
  if (res.error) return res.error;
  S = res.state;
  save();
  render();
  return null;
}
const can = k => ACTORS[ACT].can[k] || 'none';
const myProg = () => ACTORS[ACT].programme || null;
const myVils = () => ACTORS[ACT].villages || null;
const inMyVils = v => !myVils() || myVils().includes(v);
const scopeVils = () => Object.fromEntries(Object.entries(S.villages).filter(([k]) => inMyVils(k)));
// The field worker picks their worker record at entry. Other roles have a fixed record or none.
let FIELD_WORKER = 'W2';
const myWorker = () => ACTORS[ACT].pickWorker ? FIELD_WORKER : (ACTORS[ACT].worker || null);
const workerOf = () => myWorker() ? S.workers.find(w => w.id === myWorker()) : null;
const covScope = () => myProg() ? [myProg()] : Object.keys(S.programmes);
const isInt = c => S.participations.some(p => p.campaign === c.id && p.status === 'accepted');

// ---- Shared pieces ----
function tl(c, big) {
  const left = pos(dn(c.start)), w = Math.max(2, pos(dn(c.end) + 1) - left), cut = pos(dn(c.cutoff)), now = pos(dn(S.today));
  return `<div class="tl ${big ? 'tl-big' : ''}" data-tip="Bar: campaign dates. Gold line: opt-in cut-off. Black line: today."><i style="left:${left}%;width:${w}%;background:${COL[c.programme]}"></i><b class="cut" style="left:${cut}%"></b><b class="now" style="left:${now}%"></b></div>`;
}
const chip = p => `<span class="dchip" style="background:${COL[p]}">${esc(S.programmes[p])}</span>`;
const canJoin = () => can('join') !== 'none';
function cardHTML(c) {
  const st = statusOf(S, c, myProg(), canJoin());
  return `<article class="card" data-cid="${c.id}" data-tip="Select to see the campaign, its dates, its delivery plan, who is adding services, and what you can do."><div class="hero" style="background:${COL[c.programme]}"><span>${esc(S.programmes[c.programme])}</span>${isInt(c) ? '<span class="chip">Integrated</span>' : ''}</div><div class="body"><div class="row"><strong>${esc(c.ctype)}</strong><span class="status ${st.cls}">${st.label}</span></div><div class="muted small" style="margin-top:4px">${c.villages.map(v => esc(S.villages[v])).join(' · ')}</div><div style="margin-top:2px">${c.start} to ${c.end}</div>${tl(c)}<div class="muted small">Opt-in closes ${c.cutoff}${c.plan ? ` · ${fmt(c.plan.workers)} workers needed` : ''}</div></div></article>`;
}

// ---- Header, tabs, scope ----
// Entry page: one card per role, with what the role does and can do.
const CAN_LABEL = {
  cal: 'Calendar and publishing campaigns', join: 'Ask to join campaigns, or decide on joins', enum: 'Record households',
  review: 'Review flagged households', del: 'Record visits', cov: 'Coverage', pay: 'Payments',
  cdu: 'Central view, recruitment, the delivery queue, joins and geography splits', train: 'Training records', stock: 'Stock at the focal store'
};
// Role cards, grouped into rows by the programme or unit they work for.
const ROLE_ROWS = [
  { title: 'Campaign Delivery Unit (CDU)', accent: '#363636', keys: ['cdu', 'sup', 'stock', 'train', 'field'] },
  { title: 'Polio', accent: COL.polio, keys: ['prog'] },
  { title: 'Malaria (SMC) and bednets', accent: COL.smc, keys: ['plan', 'bnprog'] }
];
function roleCard(k) {
  const a = ACTORS[k];
  const caps = Object.entries(a.can).filter(([, v]) => v !== 'none').map(([key, v]) => `<li>${esc(CAN_LABEL[key] || key)}${v === 'view' ? ' (view only)' : v === 'own' ? ' (own records only)' : ''}</li>`).join('');
  const pick = a.pickWorker ? `<label class="small" style="display:block">Worker record<select id="fieldWorker" style="display:block;margin-top:4px;width:100%">${S.workers.map(w => `<option value="${w.id}" ${w.id === FIELD_WORKER ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>` : '';
  return `<article class="role"><h3>${esc(a.name)}</h3><p class="muted small" style="margin:0">${esc(a.desc)}</p>${pick}<div class="small"><b>Can</b><ul>${caps}</ul></div><button class="btn sm" data-do="act" data-a1="${k}" data-tip="Enter the prototype as this role.">Enter as ${esc(a.name)}</button></article>`;
}
function renderEntry() {
  const rows = ROLE_ROWS.map(r => `<div class="role-row" style="border-left-color:${r.accent}"><h2 class="sub">${esc(r.title)}</h2><div class="roles">${r.keys.map(roleCard).join('')}</div></div>`).join('');
  $('entryBody').innerHTML = `<h1>Choose a role</h1><p class="lead">Each role sees different screens and can do different things. Pick one to enter the prototype. Switch role at any time from the header.</p>${rows}`;
}
function tabsFor() {
  const a = ACTORS[ACT], t = [['home', 'Home', TIP.home], ['cal', 'Calendar', TIP.cal]];
  if (can('cov') !== 'none') t.push(['cov', 'Coverage', TIP.cov]);
  if (can('pay') !== 'none') t.push(['pay', 'Payments', TIP.pay]);
  if (a.central) t.push(['central', 'Central', TIP.central]);
  if (can('enum') !== 'none') t.push(['enum', 'Enumerate', TIP.enum]);
  if (can('review') !== 'none') t.push(['review', 'Review', TIP.review]);
  if (can('del') !== 'none') t.push(['del', 'Visit', TIP.del]);
  return t;
}
function renderNav() {
  if (TAB === 'entry') { $('nav').innerHTML = ''; return; }
  const vis = tabsFor();
  if (!vis.some(t => t[0] === TAB)) TAB = vis[0][0];
  $('nav').innerHTML = vis.map(([k, l, t]) => `<button class="${k === TAB ? 'on' : ''}" data-do="tab" data-a1="${k}" data-tip="${esc(t)}">${esc(l)}</button>`).join('');
}
function renderScope() {
  if (TAB === 'entry') { $('scope').innerHTML = ''; return; }
  const w = workerOf();
  const progs = w ? R.trainedFor(S, w.id) : (ACTORS[ACT].central ? Object.keys(S.programmes) : (myProg() ? [myProg()] : []));
  if (!progs.length) { $('scope').innerHTML = ''; return; }
  $('scope').innerHTML = `<span>${w ? 'Working across' : 'Scope'}:</span>${progs.map(chip).join(' ')}<span>${progs.length > 1 ? `· ${progs.length} diseases. One visit or view can cover all of them.` : '· one disease'}</span>`;
}
function showTab() {
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === TAB));
}

// ---- Home ----
function todos() {
  const mp = myProg(), today = S.today;
  const openFromOthers = S.campaigns.filter(c => (!mp || c.programme !== mp) && today <= c.cutoff && !S.participations.some(p => p.campaign === c.id && p.programme === mp));
  const flagged = S.households.filter(h => h.flag && !h.approved).length;
  const mine = mp ? S.campaigns.filter(c => c.programme === mp) : [];
  const pendingJoins = mp ? S.participations.filter(p => p.status === 'pending' && S.campaigns.some(c => c.id === p.campaign && c.programme === mp)).length : 0;
  const w = workerOf(), wn = w ? R.trainedFor(S, w.id).length : 0;
  const T = {
    field: [['Record a household', 'Visit each household in your village and record its members and GPS. Possible duplicates are flagged for review.', 'Open Enumerate', 'tab', 'enum', plural(S.households.length, 'household') + ' recorded so far'], ['Record visits across your diseases', 'One visit can record doses and registrations for every disease you are trained for, under live campaigns.', 'Open Visit', 'tab', 'del', wn + ' diseases in your scope']],
    sup: [['Review flagged households', 'Approve or reject possible duplicates. Approved households count.', 'Open review', 'tab', 'review', flagged + ' waiting for a decision'], ['Check coverage across diseases', 'See coverage on a map and in tables, for every programme.', 'Open coverage', 'tab', 'cov', plural(S.households.length, 'household')]],
    plan: [['Publish a campaign', 'Lead a campaign for your programme: set the villages, dates, delivery plan and opt-in cut-off.', 'Publish', 'publish', '', plural(mine.length, 'campaign') + ' you lead']],
    stock: [['Receive and issue stock', 'Receive commodities at the focal store, then issue them to delivery teams. Each dose is issued from stock.', 'Open central view', 'tab', 'central', S.stock.map(s => fmt(s.qty) + ' ' + s.commodity).join(', ') || 'No stock recorded']],
    train: [['Record training', 'Record training for campaign workers. A worker is cleared for a disease once its training has ended.', 'Open central view', 'tab', 'central', plural(S.training.length, 'training record')]],
    cdu: [['Plan worker recruitment', 'See how many workers each campaign needs, and record how many are recruited.', 'Open central view', 'tab', 'central', S.campaigns.filter(c => c.plan).length + ' campaigns with plans'], ['Watch the delivery queue', 'See every service added to a shared campaign, across all diseases.', 'Open central view', 'tab', 'central', S.participations.filter(p => p.status === 'accepted').length + ' added']],
    prog: [['Publish a Polio campaign', 'Set the villages, dates, delivery plan and opt-in cut-off for a Polio campaign.', 'Publish', 'publish', '', plural(mine.length, 'campaign') + ' you lead']],
    bnprog: [['Publish a Bednets campaign', 'Set the villages, dates, delivery plan and opt-in cut-off for a Bednets campaign.', 'Publish', 'publish', '', plural(mine.length, 'campaign') + ' you lead']]
  };
  // Lead and adding roles also see what is waiting for them, and what is open to add.
  const adding = (mp && can('join') === 'full') ? [['Find campaigns to add services to', 'Open a campaign to see its details, then ask to add your service on its shared dates.', 'Open calendar', 'tab', 'cal', openFromOthers.length + ' open to add to']] : [];
  const decide = (can('cdu') === 'full' && S.participations.some(p => p.status === 'pending')) ? [['Decide joins', 'Accept or decline services that programmes ask to add to campaigns, and record geography splits.', 'Open central view', 'tab', 'central', S.participations.filter(p => p.status === 'pending').length + ' waiting for the CDU']] : [];
  return [...decide, ...adding, ...(T[ACT] || [])];
}
function renderHome() {
  const a = ACTORS[ACT];
  const tiles = todos().map(([t, b, btn, kind, dest, count]) => `<div class="todo" data-tip="${esc(b)}"><h2 style="font-size:17px">${esc(t)}</h2><p>${esc(b)}</p><div class="muted small">${esc(count)}</div><button class="btn sm" data-do="${kind}" data-a1="${dest}" data-tip="${esc(kind === 'publish' ? 'Opens the publish form' : TIP[dest] || 'Opens the screen for this step')}">${esc(btn)}</button></div>`).join('') || '<p class="empty">Nothing needs your attention right now.</p>';
  $('homeBody').innerHTML = `<h1>Hello, ${esc(a.name)}</h1><p class="lead">${esc(a.intro)}</p><h3>Your next steps</h3><div class="grid2">${tiles}</div><h3>How a campaign moves</h3><div class="steps">${INTRO_STEPS.map(([t, b]) => `<div class="step" data-tip="${esc(b)}"><b>${esc(t)}</b><span class="muted small">${esc(b)}</span></div>`).join('')}</div>`;
}

// ---- Calendar ----
function filteredCamps() {
  return S.campaigns.filter(c => (!fType || c.ctype === fType) && (!fGeo || c.villages.some(v => unitUnder(S, v, fGeo))));
}
// Campaigns by month for one year: disease groups down the left, months across the top.
// Each campaign is a row, and bars span the months it runs. Services other programmes added are nested under it.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function yearPos(iso, end) {
  const [y, m, d] = iso.split('-').map(Number);
  if (y < calY) return 0;
  if (y > calY) return 100;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return ((m - 1) + (end ? d / dim : (d - 1) / dim)) / 12 * 100;
}
function timelineHTML(shown) {
  const todayLine = +S.today.slice(0, 4) === calY ? `<i class="tl-today" style="left:${yearPos(S.today, false)}%"></i>` : '';
  const head = `<div class="tl-r head"><div class="tl-lab">Disease and campaign</div><div class="tl-trk">${MON.map(m => `<span>${m}</span>`).join('')}</div></div>`;
  const groups = Object.keys(S.programmes).map(p => {
    const list = shown.filter(c => c.programme === p).sort((a, b) => dn(a.start) - dn(b.start));
    if (!list.length) return '';
    const head2 = `<div class="tl-r grp"><div class="tl-lab">${chip(p)} <span class="muted small">${plural(list.length, 'campaign')}</span></div><div class="tl-trk">${todayLine}</div></div>`;
    const rows = list.map(c => {
      const l = yearPos(c.start, false), w = Math.max(yearPos(c.end, true) - l, 1);
      const cut = yearPos(c.cutoff, false);
      const st = statusOf(S, c, myProg(), canJoin());
      const camp = `<div class="tl-r li"><div class="tl-lab" data-cid="${c.id}" data-tip="Open ${esc(c.id)}: details, delivery plan and what you can do."><b>${esc(c.ctype)}</b> <span class="muted small">${esc(c.id)}</span> <span class="status ${st.cls}">${st.label}</span><br><span class="muted small">${c.villages.map(v => esc(S.villages[v])).join(' · ')}</span><br><span class="muted small">${c.start} to ${c.end} · Opt-in closes ${c.cutoff}</span></div><div class="tl-trk">${todayLine}<span class="tl-cut" style="left:${cut}%" data-tip="Opt-in cut-off: ${c.cutoff}"></span><button class="tl-bar" data-cid="${c.id}" style="left:${l}%;width:${w}%;background:${COL[c.programme]}" data-tip="${esc(S.programmes[c.programme])} ${esc(c.id)}, ${c.start} to ${c.end}.">${esc(S.programmes[c.programme])} · ${esc(c.ctype)}</button></div></div>`;
      const pis = S.participations.filter(x => x.campaign === c.id).map(x => {
        const acc = x.status === 'accepted';
        const style = acc ? `background:${COL[x.programme]}` : `background:#fff;color:${COL[x.programme]};border:1.5px dashed ${COL[x.programme]}`;
        return `<div class="tl-r pi"><div class="tl-lab" data-cid="${c.id}"><span class="muted small">+</span> ${esc(S.programmes[x.programme])} · ${esc(x.ctype || 'service')} <span class="status ${acc ? 'ok' : 'open'}">${acc ? 'Added' : 'Pending'}</span><br><span class="muted small">${(x.villages || c.villages).map(v => esc(S.villages[v])).join(' · ')}</span></div><div class="tl-trk">${todayLine}<button class="tl-bar" data-cid="${c.id}" style="left:${l}%;width:${w}%;${style}" data-tip="${acc ? 'Added' : 'Waiting for a decision'}: ${esc(S.programmes[x.programme])} on the shared dates of ${esc(c.id)}.">${esc(S.programmes[x.programme])}</button></div></div>`;
      }).join('');
      return camp + pis;
    }).join('');
    return head2 + rows;
  }).join('');
  return `<div class="tl-wrap"><div class="tl-min">${head}${groups || '<p class="empty">No campaigns in this year here. Move the map, choose Whole district, or change the year.</p>'}</div></div>`;
}
function calGridHTML(shown, firstDay, n, lead) {
  const ev = {}, bars = {};
  const push = (m, k, v) => { (m[k] = m[k] || []).push(v); };
  shown.forEach(c => {
    push(ev, c.start, { t: 'start', c });
    push(ev, c.cutoff, { t: 'cut', c });
    if (c.plan && c.plan.ts) push(ev, c.plan.ts, { t: 'train', c });
    for (let x = dn(c.start); x <= dn(c.end); x++) push(bars, isoOf(x), c);
  });
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="cal-dow">${d}</div>`).join('');
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div class="cal-day out"></div>';
  for (let d = 1; d <= n; d++) {
    const key = isoOf(firstDay + d - 1);
    const chips = (ev[key] || []).map(e => {
      const c = e.c, lab = S.programmes[c.programme];
      if (e.t === 'cut') return `<button class="cal-ev cut" data-cid="${c.id}" data-tip="Opt-in cut-off for ${esc(lab)} ${c.id}. Other programmes can add services until this day.">Cut-off · ${esc(lab)}</button>`;
      if (e.t === 'train') return `<button class="cal-ev train" data-cid="${c.id}" data-tip="Training starts for ${esc(lab)} ${c.id}.">Training · ${esc(lab)}</button>`;
      return `<button class="cal-ev" style="background:${COL[c.programme]}" data-cid="${c.id}" data-tip="${esc(lab)} ${c.id} (${esc(c.ctype)}) starts today and runs to ${c.end}.">Starts · ${esc(lab)}</button>`;
    }).join('');
    const barHTML = (bars[key] || []).map(c => `<div class="cal-bar" style="background:${COL[c.programme]}" data-tip="${esc(S.programmes[c.programme])} ${c.id} is running on this day."></div>`).join('');
    cells += `<div class="cal-day ${key === S.today ? 'today' : ''}"><div class="cal-num">${d}</div>${chips}<div class="cal-bars">${barHTML}</div></div>`;
  }
  return `<div class="cal-grid">${dow}${cells}</div>`;
}
const CAL_LEGEND = `<div class="cal-legend"><span data-tip="A campaign starts on this day. Coloured in its programme's colour."><b>Starts</b>: programme colour</span><span data-tip="Last day other programmes can add services. Outlined in gold."><b>Cut-off</b>: gold outline</span><span data-tip="Workers begin training on this day. Dashed outline."><b>Training</b>: dashed outline</span><span data-tip="A thin bar at the foot of a day marks each campaign running that day."><b>Bars</b>: campaigns running that day</span></div>`;
function inCalArea(c) {
  if (!calArea || !calLeaf) return true;
  const b = calLeaf.getBounds();
  return c.villages.some(v => { const p = vCentre(v); return p && b.contains([p.lat, p.lng]); });
}
function renderCal() {
  if (!$('calBody')) return;
  $('calF').innerHTML = '<option value="all">All diseases</option>' + Object.entries(S.programmes).map(([k, v]) => `<option value="${k}" ${k === calF ? 'selected' : ''}>${esc(v)}</option>`).join('');
  if (calView === 'list') {
    const yStart = Date.UTC(calY, 0, 1) / DAY, yEnd = Date.UTC(calY, 11, 31) / DAY;
    const yearCams = filteredCamps().filter(c => (calF === 'all' || c.programme === calF) && dn(c.start) <= yEnd && dn(c.end) >= yStart);
    const shownY = yearCams.filter(inCalArea);
    $('calTitle').textContent = String(calY);
    $('calCount').textContent = `${shownY.length} of ${yearCams.length} campaign${yearCams.length === 1 ? '' : 's'} ${calArea ? 'in the map area' : 'across the district'} in ${calY}`;
    document.querySelectorAll('#calViewSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === calView));
    document.querySelectorAll('#calAreaSeg button').forEach(b => b.classList.toggle('on', (b.dataset.a === '1') === calArea));
    $('calBody').innerHTML = timelineHTML(shownY);
    renderCalMap(shownY);
    return;
  }
  $('calTitle').textContent = new Date(Date.UTC(calY, calM, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const firstDay = Date.UTC(calY, calM, 1) / 86400000;
  const n = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate();
  const lead = new Date(Date.UTC(calY, calM, 1)).getUTCDay();
  const last = firstDay + n - 1;
  const monthCams = filteredCamps().filter(c => (calF === 'all' || c.programme === calF) && dn(c.start) <= last && dn(c.end) >= firstDay);
  const shown = monthCams.filter(inCalArea);
  $('calCount').textContent = `${shown.length} of ${monthCams.length} campaign${monthCams.length === 1 ? '' : 's'} ${calArea ? 'in the map area' : 'across the district'} this month`;
  document.querySelectorAll('#calViewSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === calView));
  document.querySelectorAll('#calAreaSeg button').forEach(b => b.classList.toggle('on', (b.dataset.a === '1') === calArea));
  $('calBody').innerHTML = CAL_LEGEND + calGridHTML(shown, firstDay, n, lead);
  renderCalMap(shown);
}
function renderCalMap(shown) {
  if (!calLeaf || !calPins) return;
  calPins.clearLayers();
  const byV = {};
  shown.forEach(c => c.villages.forEach(v => { if (vCentre(v)) (byV[v] = byV[v] || []).push(c); }));
  Object.entries(byV).forEach(([v, list]) => {
    const p = vCentre(v);
    const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="vpin">${esc(S.villages[v])} · ${list.length}</div>`, iconSize: null }) });
    const rows = list.map(c => `<div style="margin:6px 0"><span style="color:${COL[c.programme]}">●</span> <b>${esc(S.programmes[c.programme])}</b> · ${esc(c.ctype)}<br><span class="muted">${c.start} to ${c.end}</span> <button class="btn sm" data-cid="${c.id}">Open</button></div>`).join('');
    m.bindPopup(`<b>${esc(S.villages[v])}</b>${rows}`);
    m.addTo(calPins);
  });
}
function vCentre(v) {
  const hv = S.households.filter(h => h.village === v);
  if (!hv.length) return null;
  return { lat: hv.reduce((a, h) => a + h.lat, 0) / hv.length, lng: hv.reduce((a, h) => a + h.lng, 0) / hv.length };
}
function ensureCalMap() {
  if (TAB !== 'cal') return;
  const el = $('calMap'); if (!el) return;
  if (typeof L === 'undefined') { el.innerHTML = '<p class="empty" style="padding:20px">The map library did not load from cdnjs.cloudflare.com.</p>'; return; }
  if (!calLeaf) {
    if (!el.offsetWidth) return;
    calLeaf = newMap(el);
    calHH = L.layerGroup().addTo(calLeaf);
    calPins = L.layerGroup().addTo(calLeaf);
    S.households.forEach(h => L.circleMarker([h.lat, h.lng], { radius: 5, color: '#FFFFFF', weight: 1.5, fillColor: '#787878', fillOpacity: 1 }).bindTooltip(`${h.id} ${h.head}, ${S.villages[h.village]}`).addTo(calHH));
    if (S.households.length) calLeaf.fitBounds(L.latLngBounds(S.households.map(h => [h.lat, h.lng])).pad(0.3), { maxZoom: 16 });
    calLeaf.on('moveend', () => renderCal());
  } else calLeaf.invalidateSize();
  setTimeout(() => { if (calLeaf) calLeaf.invalidateSize(); }, 0);
  renderCal();
}

// ---- Map helpers ----
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
// Country outlines, so the map shows geography even when tile servers are blocked.
function addOutlines(m) {
  if (!window.__outlinesP) {
    window.__outlinesP = Promise.all([
      fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json').then(r => r.json()),
      loadScript('https://cdn.jsdelivr.net/npm/topojson-client@3')
    ]).then(([topo]) => topojson.feature(topo, topo.objects.countries));
  }
  window.__outlinesP.then(g => {
    L.geoJSON(g, { interactive: false, style: { color: '#8E8B88', weight: 1, fillColor: '#F3F1EF', fillOpacity: 0.6 } }).addTo(m);
  }).catch(() => {});
}
function newMap(el) {
  const m = L.map(el);
  addOutlines(m);
  let warned = false;
  if (MAP_TILE_URL) L.tileLayer(MAP_TILE_URL, { maxZoom: 19, attribution: OSM_ATTR, referrerPolicy: 'origin' }).on('tileerror', () => {
    if (warned) return; warned = true;
    const n = document.createElement('div');
    n.style.cssText = 'position:absolute;top:10px;left:10px;z-index:1000;background:#fff;padding:6px 10px;border-radius:10px;font-size:12px;box-shadow:0 1px 3px rgba(0,0,0,.15)';
    n.textContent = 'Map tiles did not load. Pins and households still show.';
    el.appendChild(n);
  }).addTo(m);
  return m;
}

// ---- Central ----
function attnHTML() {
  const items = R.attentionItems(S);
  if (!items.length) return '<div class="notice">Nothing needs attention.</div>';
  return `<div class="notice"><b>Needs attention</b><ul style="margin:8px 0 0;padding-left:18px">${items.map(i => `<li>${esc(i.text)}</li>`).join('')}</ul></div>`;
}
function impactCardHTML(p, canDo) {
  const im = R.joinImpact(S, p.id);
  if (im.error) return `<p class="err">${esc(im.error)}</p>`;
  const row = (what, now, after, note) => `<tr><td>${what}</td><td>${now}</td><td><b>${after}</b></td><td class="muted small">${note}</td></tr>`;
  const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const rows = [
    row('Workers needed', fmt(im.plan.workers), fmt(im.needAfter), im.extraWorkers ? `+${plural(im.extraWorkers, 'worker')} on the team` : 'No extra workers'),
    row('Workers recruited', fmt(im.recruited), fmt(im.needAfter), im.toRecruit ? `${plural(im.toRecruit, 'worker')} still to recruit` : 'Recruitment covers it'),
    row('Supervisors', fmt(im.plan.supervisors), fmt(im.supAfter), im.supAfter > im.plan.supervisors ? `${plural(im.supAfter - im.plan.supervisors, 'more supervisor')}` : 'No change'),
    row('Days to finish with recruited workers', im.dayNow ?? 'none yet', im.dayAfter ?? 'none yet', `Campaign has ${im.plan.days} days`),
    row(`${esc(im.joiner)}-trained workers free by ${im.start}`, fmt(im.available), fmt(im.needAfter), `${fmt(im.trained)} trained, ${fmt(im.committedWorkers)} already committed` + (im.trainingGap ? `; ${fmt(im.trainingGap)} short` : '')),
    row(`${esc(im.commodity)} doses`, `${fmt(im.leadDoses + im.otherDoses)} committed`, fmt(im.leadDoses + im.otherDoses + im.doses), `${fmt(im.doses)} for ${esc(im.joiner)}`),
    row(`${esc(im.commodity)} on hand`, fmt(im.have), fmt(im.stockLeft), im.stockLeft < 0 ? `Short by ${fmt(-im.stockLeft)}` : 'Enough stock'),
    row(`Payments for the ${esc(im.joiner)} service`, '0', im.pay.toFixed(2), `${fmt(im.doses)} doses and ${fmt(im.people)} information tasks at placeholder rates`),
    row('People reached by the service', '0', fmt(Math.round(im.people * im.tcov / 100)), `${fmt(im.people)} target people at ${im.tcov}% coverage`)
  ].join('');
  const items = [
    ...im.blocks.map(b => `<li class="err"><b>Blocks accept.</b> ${esc(b)}</li>`),
    ...im.warns.map(w => `<li class="warn">${esc(w)}</li>`)
  ].join('');
  const issues = items ? `<ul style="margin:8px 0;padding-left:18px">${items}</ul>` : '<p class="ok small" style="margin:8px 0">No warnings. Every check passes.</p>';
  const ack = canDo ? `<label class="small" style="display:block;margin-top:10px"><input type="checkbox" id="ack_${p.id}"> I have read these consequences and accept them for ${esc(im.lead)}'s campaign</label>` : '';
  const acts = canDo ? `<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn sm" data-do="decide" data-a1="${p.id}" data-a2="1" ${im.canAccept ? '' : 'disabled'} data-tip="${im.canAccept ? 'Add this service to the campaign. The consequences above take effect.' : esc('Blocked: ' + im.blocks[0])}">Accept and add to ${esc(im.campaign)}</button>
      <button class="btn ghost sm" data-do="decide" data-a1="${p.id}" data-a2="0" data-tip="Remove this request. The campaign is unchanged.">Decline</button>
    </div>` : '';
  return `<div class="decision" style="border:1px solid #bbb;border-radius:8px;padding:14px;margin:12px 0">
    <div><b>${esc(im.joiner)}</b> asks to add <b>${esc(im.ctype || 'a service')}</b> to <b>${esc(im.campaign)}</b>, led by ${esc(im.lead)}</div>
    <div class="muted small">${esc(im.villages.join(', '))} · ${im.start} to ${im.end} · opt-in closes ${im.cutoff}</div>
    <table style="margin-top:8px"><thead><tr><th>What changes</th><th>Now</th><th>If accepted</th><th>Detail</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small" style="margin:8px 0 0">Assumes ${R.WORK_MINUTES} working minutes per worker per day, ${esc(im.joiner)} visits people at the ${esc(im.lead)} pace plus ${fmt(im.addMin)} extra minutes each, and ${fmt(im.trainDays)} days of training for new workers.</p>
    ${issues}
    ${ack}${acts}
  </div>`;
}
function cduJoinsHTML() {
  if (can('cdu') === 'none') return '';
  const canDo = can('cdu') === 'full';
  const pending = S.participations.filter(p => p.status === 'pending');
  const cards = pending.map(p => impactCardHTML(p, canDo)).join('') || '<p class="muted">No joins are waiting for a decision.</p>';
  const pp = Object.entries(S.programmes).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const vv = Object.entries(S.villages).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const splitRows = (S.splits || []).map(s => `<tr><td>${esc(S.villages[s.village])}</td><td>${s.between.map(p => esc(S.programmes[p])).join(' and ')}</td><td>${esc(S.programmes[s.lead])}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No splits recorded.</td></tr>';
  const splitForm = canDo ? `
    <div class="two">
      <div class="field"><label>Village</label><select id="spV" data-tip="The village two lead programmes overlap in.">${vv}</select></div>
      <div class="field"><label>Leading programme</label><select id="spL" data-tip="The programme that leads this village for the overlapping dates.">${pp}</select></div>
    </div>
    <div class="two">
      <div class="field"><label>First programme</label><select id="spA">${pp}</select></div>
      <div class="field"><label>Second programme</label><select id="spB">${pp}</select></div>
    </div>
    <label class="small"><input type="checkbox" id="spAgree"> Both programmes have agreed this split</label>
    <div style="margin-top:8px"><button class="btn sm" data-do="split" data-tip="Record which programme leads this village. Publishing in the village is refused until a split is recorded.">Record split</button></div>` : '<p class="muted small">Your role can see splits but not record them.</p>';
  return `<h2 class="sub">Needs your decision${pending.length ? ` · ${pending.length}` : ''}</h2>
  <p class="muted small">${canDo ? 'Each request shows what accepting it changes in the lead campaign: workers, supervisors, days, training, stock, payments and people reached. Accept is blocked where the cut-off has passed or stock is short.' : 'Your role can see the requests the CDU is deciding. Only the CDU accepts or declines.'}</p>
  ${MSG.join ? `<p class="err">${esc(MSG.join)}</p>` : ''}
  ${cards}
  <div class="two">
    <div><h3>Record a geography split</h3>${splitForm}</div>
    <div><h3>Recorded splits</h3><table><thead><tr><th>Village</th><th>Between</th><th>Leads</th></tr></thead><tbody>${splitRows}</tbody></table></div>
  </div>`;
}
function renderCentral() {
  $('fGeo').innerHTML = '<option value="">All geographies</option>' + S.units.map(u => `<option value="${u.id}" ${u.id === fGeo ? 'selected' : ''}>${esc(u.level)}: ${esc(u.name)}</option>`).join('');
  $('fType').innerHTML = '<option value="">All campaign types</option>' + S.ctypes.map(t => `<option ${t === fType ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const list = filteredCamps();
  $('countAll').textContent = `${list.length} campaign${list.length === 1 ? '' : 's'} across all diseases`;
  $('centralGrid').innerHTML = list.map(cardHTML).join('') || '<p class="empty">No campaigns match these filters.</p>';
  $('attn').innerHTML = attnHTML();
  $('trainStock').innerHTML = trainStockHTML();
  $('cduJoins').innerHTML = cduJoinsHTML();
  const recruitCell = c => can('cdu') === 'full'
    ? `<input type="number" min="0" value="${c.recruited || 0}" style="width:90px" data-ch="recruit" data-a1="${c.id}" data-tip="Workers recruited for this campaign so far.">`
    : fmt(c.recruited || 0);
  $('planRows').innerHTML = S.campaigns.filter(c => c.plan).map(c => { const p = c.plan; return `<tr><td>${c.id} · ${esc(c.ctype)}</td><td>${esc(S.programmes[c.programme])}</td><td>${c.start} to ${c.end}</td><td>${p.ts} to ${p.te}</td><td>${fmt(p.total)}</td><td>${fmt(p.workers)}</td><td>${recruitCell(c)}</td><td>${fmt(p.supervisors)}</td><td>${fmt(p.doses)}</td></tr>`; }).join('')
    || '<tr><td colspan="9" class="muted">No campaigns have a delivery plan yet.</td></tr>';
  $('cduRows').innerHTML = S.participations.filter(p => p.status === 'accepted').map(p => {
    const c = S.campaigns.find(x => x.id === p.campaign); if (!c) return '';
    return `<tr><td>${esc(S.programmes[p.programme])}</td><td>${c.id} · ${esc(S.programmes[c.programme])} · ${esc(c.ctype)}</td><td>${c.start} to ${c.end}</td><td>${(p.villages || c.villages).map(v => esc(S.villages[v])).join(', ')}${p.ctype ? ` · ${esc(p.ctype)}` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="muted">No services have been added to a campaign yet.</td></tr>';
}

// Messages from the training and stock forms, kept across re-renders until the next success.
let MSG = { train: '', stock: '', join: '' };
function trainStockHTML() {
  const canT = can('train') === 'full', canS = can('stock') === 'full', canSee = can('stock') !== 'none';
  if (!canT && !canSee) return '';
  const pw = S.workers.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
  const pp = Object.entries(S.programmes).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const trainRows = S.training.map(t => {
    const w = S.workers.find(x => x.id === t.worker), done = t.end <= S.today;
    return `<tr><td>${esc(w ? w.name : '')}</td><td>${esc(S.programmes[t.programme])}</td><td>${t.start} to ${t.end}</td><td><span class="status ${done ? 'ok' : 'open'}">${done ? 'Trained' : 'In training'}</span></td></tr>`;
  }).join('') || '<tr><td colspan="4" class="muted">No training recorded.</td></tr>';
  const stockRows = S.stock.map(s => `<tr><td>${esc(s.commodity)}</td><td>${fmt(s.qty)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">No stock recorded.</td></tr>';
  const trainForm = canT ? `
    <div class="field"><label>Worker</label><select id="trW" data-tip="The worker whose training this is.">${pw}</select></div>
    <div class="field"><label>Disease</label><select id="trP" data-tip="The disease the worker is trained to deliver.">${pp}</select></div>
    <div class="two"><div class="field"><label>Training starts</label><input type="date" id="trS"></div><div class="field"><label>Training ends</label><input type="date" id="trE" data-tip="The worker is cleared for this disease from this day, once it has passed."></div></div>
    <button class="btn sm" data-do="train" data-tip="Record the training. The worker is cleared for the disease once it has ended.">Record training</button>
    <div style="margin-top:8px">${MSG.train ? `<span class="err">${esc(MSG.train)}</span>` : ''}</div>` : '<p class="muted small">Your role can see training records but not change them.</p>';
  const stockForm = canS ? `
    <div class="two"><div class="field"><label>Commodity</label><input type="text" id="stC" placeholder="e.g. Drug" data-tip="Must match the commodity named in a plan to count against it."></div><div class="field"><label>Quantity received</label><input type="number" min="1" id="stQ" data-tip="Units received at the focal store."></div></div>
    <button class="btn sm" data-do="receive" data-tip="Add the received quantity to stock on hand.">Receive stock</button>
    <div style="margin-top:8px">${MSG.stock ? `<span class="err">${esc(MSG.stock)}</span>` : ''}</div>` : '<p class="muted small">Stock is received by the Stock Keeper.</p>';
  return `<h2 class="sub">Training and stock</h2>
  <div class="two">
    <div>
      <h3>Training records</h3>
      <p class="muted small">A worker is cleared for a disease only once its training has ended. Until then, visits for that disease are refused.</p>
      ${trainForm}
      <table style="margin-top:12px"><thead><tr><th>Worker</th><th>Disease</th><th>Dates</th><th>Status</th></tr></thead><tbody>${trainRows}</tbody></table>
    </div>
    <div>
      <h3>Stock at the focal store</h3>
      <p class="muted small">Each dose is issued from stock. A visit that would use more than is on hand is refused.</p>
      ${stockForm}
      <table style="margin-top:12px"><thead><tr><th>Commodity</th><th>On hand</th></tr></thead><tbody>${stockRows}</tbody></table>
    </div>
  </div>`;
}

// ---- Coverage ----
function covOptions() {
  const sc = covScope(), o = [];
  if (sc.length > 1) o.push(['all', 'Any programme']);
  sc.forEach(p => o.push([p, S.programmes[p]]));
  return o;
}
function fixSel(sel) { const o = covOptions().map(x => x[0]); return o.includes(sel) ? sel : o[0]; }
const covProgs = () => covSel === 'all' ? covScope() : [covSel];
const covOK = (h, m, progs) => R.covOK(S, h, m, progs);
const memberProgs = (h, m) => R.memberProgs(S, h, m);
function targetHTML(progs) {
  const t = R.coverageTarget(S, progs);
  if (!t) return '<p class="muted small">No delivery plan recorded for this programme yet, so there is no target to compare with.</p>';
  const pct = t.target ? Math.round(t.reached / t.target * 100) : 0;
  return `<div class="facts" style="grid-template-columns:repeat(3,1fr)"><div class="fact" data-tip="People reached in the villages of the planned campaigns, against the target people in their plans. Reached counts members with a dose."><small>Reached against target</small><b>${fmt(t.reached)} of ${fmt(t.target)}</b> (${pct}%)</div><div class="fact" data-tip="Doses recorded under the planned campaigns, against the doses in their delivery plans."><small>Doses used against planned</small><b>${fmt(t.used)} of ${fmt(t.planned)}</b></div><div class="fact" data-tip="Campaigns with a delivery plan in the programme(s) in view."><small>Planned campaigns</small><b>${t.campaigns}</b></div></div>`;
}
function xHTML() {
  const sc = covScope(), rr = R.householdReach(S, sc);
  const summary = `<div class="facts" style="grid-template-columns:repeat(3,1fr)"><div class="fact" data-tip="Households where no disease has given a dose yet."><small>Reached by no disease</small><b>${rr.none}</b></div><div class="fact" data-tip="Households reached by exactly one disease."><small>Reached by one disease</small><b>${rr.one}</b></div><div class="fact" data-tip="Households reached by two or more diseases. One household, several services."><small>Reached by two or more</small><b>${rr.many}</b></div></div>`;
  const table = `<table><thead><tr><th>Household</th><th>Village</th><th>Diseases reached</th><th>Members reached</th></tr></thead><tbody>${rr.rows.map(r => `<tr><td>${r.h.id} ${esc(r.h.head)}</td><td>${esc(S.villages[r.h.village])}</td><td>${r.diseases.map(chip).join(' ') || '<span class="muted">None yet</span>'}</td><td>${r.members} of ${r.h.members.length}</td></tr>`).join('')}</tbody></table>`;
  return `<p class="muted small">Across ${sc.length > 1 ? 'all diseases in view' : esc(S.programmes[sc[0]])}. A household counts once, however many diseases reach it. "Reached" means a dose was given.</p>` + summary + table;
}
function covHTML(progs) {
  if (covV === 'x') return xHTML();
  const tags = list => list.map(p => `<span class="tag">${esc(S.programmes[p])}</span>`).join('') || '<span class="muted">None</span>';
  const pill = ok => ok ? '<span class="status ok">Covered</span>' : '<span class="status">Not yet</span>';
  if (covV === 'ind') {
    return '<table><thead><tr><th>Village</th><th>Household</th><th>Member</th><th>Status</th><th>Covered by</th></tr></thead><tbody>' +
      S.households.flatMap(h => h.members.map(m => { const ok = covOK(h, m, progs); return `<tr><td>${esc(S.villages[h.village])}</td><td>${h.id} ${esc(h.head)}</td><td>${esc(m.name)}</td><td>${pill(ok)}</td><td>${tags(memberProgs(h, m).filter(p => progs.includes(p)))}</td></tr>`; })).join('') + '</tbody></table>';
  }
  if (covV === 'hh') {
    return '<table><thead><tr><th>Household</th><th>Village</th><th>Members</th><th>Covered</th><th>Covered by</th></tr></thead><tbody>' +
      S.households.map(h => { const c = h.members.filter(m => covOK(h, m, progs)).length; const by = [...new Set(h.members.flatMap(m => memberProgs(h, m)))].filter(p => progs.includes(p)); return `<tr><td>${h.id} ${esc(h.head)}</td><td>${esc(S.villages[h.village])}</td><td>${h.members.length}</td><td>${c} of ${h.members.length}</td><td>${tags(by)}</td></tr>`; }).join('') + '</tbody></table>';
  }
  return '<table><thead><tr><th>Village</th><th>Households</th><th>Fully covered</th><th>Partly covered</th><th>Not covered</th></tr></thead><tbody>' +
    Object.keys(S.villages).map(vid => {
      const hs = S.households.filter(h => h.village === vid);
      const full = hs.filter(h => h.members.every(m => covOK(h, m, progs))).length;
      const none = hs.filter(h => !h.members.some(m => covOK(h, m, progs))).length;
      return `<tr><td>${esc(S.villages[vid])}</td><td>${hs.length}</td><td>${full}</td><td>${hs.length - full - none}</td><td>${none}</td></tr>`;
    }).join('') + '</tbody></table>';
}
function legendHTML() {
  const sw = (col, txt, border) => `<span><span class="dot" style="background:${col};${border ? 'border:2.5px solid #787878;box-sizing:border-box' : ''}"></span>${txt}</span>`;
  return covV === 'x'
    ? sw('#00703C', 'Two or more diseases') + sw('#EA8D00', 'One disease') + sw('#FFFFFF', 'None', 1)
    : sw('#00703C', 'All members covered') + sw('#EA8D00', 'Some members covered') + sw('#FFFFFF', 'None covered', 1);
}
function ensureCovMap() {
  if (TAB !== 'cov') return;
  const el = $('covMap'); if (!el) return;
  if (typeof L === 'undefined') { el.innerHTML = '<p class="empty" style="padding:20px">The map library did not load from cdnjs.cloudflare.com.</p>'; return; }
  if (!covLeaf) {
    if (!el.offsetWidth) return;
    covLeaf = newMap(el);
    covLayer = L.layerGroup().addTo(covLeaf);
  } else covLeaf.invalidateSize();
  drawCovMap();
}
function drawCovMap() {
  if (!covLeaf) return;
  covLayer.clearLayers();
  const progs = covProgs(), label = progs.length === 1 ? S.programmes[progs[0]] : 'any programme';
  S.households.forEach(h => {
    const n = h.members.length, c = h.members.filter(m => covOK(h, m, progs)).length;
    const dz = covScope().filter(p => h.members.some(m => covOK(h, m, [p]))).length;
    const fill = covV === 'x' ? (dz >= 2 ? '#00703C' : dz === 1 ? '#EA8D00' : '#FFFFFF') : (c === n ? '#00703C' : c > 0 ? '#EA8D00' : '#FFFFFF');
    const tip = covV === 'x' ? `${h.id} ${h.head}, ${S.villages[h.village]}: reached by ${dz} disease${dz === 1 ? '' : 's'}.` : `${h.id} ${h.head}, ${S.villages[h.village]}: ${c} of ${n} members covered for ${label}.`;
    L.circleMarker([h.lat, h.lng], { radius: 10, color: (covV === 'x' ? dz : c) === 0 ? '#787878' : '#FFFFFF', weight: 2.5, fillColor: fill, fillOpacity: 1 }).bindTooltip(tip).addTo(covLayer);
  });
  if (!covFitted && S.households.length) { covLeaf.fitBounds(L.latLngBounds(S.households.map(h => [h.lat, h.lng])).pad(0.3), { maxZoom: 16 }); covFitted = true; }
}
function renderCoverage() {
  covSel = fixSel(covSel);
  $('covSel').innerHTML = covOptions().map(([k, v]) => `<option value="${k}" ${k === covSel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  document.querySelectorAll('.covSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === covV));
  const progs = covProgs();
  const label = progs.length === 1 ? S.programmes[progs[0]] : 'any programme';
  $('covLead').textContent = covV === 'x' ? 'Household reach across every disease in view. Each dot is a household at its GPS point.' : `Which households and members have been reached by ${label}. Each dot on the map is a household, at its recorded GPS point.`;
  $('covTarget').innerHTML = covV === 'x' ? '' : targetHTML(progs);
  $('covLegend').innerHTML = legendHTML();
  $('covTable').innerHTML = covHTML(progs);
  drawCovMap();
}

// ---- Payments ----
function renderPayments() {
  paySel = fixSel(paySel);
  $('paySel').innerHTML = covOptions().map(([k, v]) => `<option value="${k}" ${k === paySel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const progs = paySel === 'all' ? covScope() : [paySel];
  const rows = R.paymentRows(S, progs).map(r => `<tr><td>${esc(r.worker)}</td><td>${esc(S.programmes[r.programme])}</td><td>${r.doses}</td><td>${r.info}</td><td>$${r.amount.toFixed(2)}</td></tr>`).join('');
  $('payBody').innerHTML = `<table><thead><tr><th>Worker</th><th>Programme</th><th>Doses</th><th>Registrations</th><th>Amount</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No payments yet.</td></tr>'}</tbody></table><p class="muted small">Rates are placeholders.</p>`;
}

// ---- Enumeration and review ----
function renderEnum() {
  const f = can('enum') === 'full';
  $('enumForm').style.display = f ? 'block' : 'none';
  $('enumNote').style.display = f ? 'none' : 'block';
  $('enV').innerHTML = Object.entries(scopeVils()).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('hhList').innerHTML = (myVils() ? '<p class="muted small">Showing households in your villages only.</p>' : '') +
    S.households.filter(h => inMyVils(h.village)).map(h => `<div class="tile" data-tip="Household ${esc(h.id)}. Flagged households wait for a Data Quality Supervisor."><div class="row"><strong>${h.id} · ${esc(h.head)}</strong><span class="muted small">${esc(S.villages[h.village])}</span></div><div class="muted small" style="margin-top:4px">${h.members.map(m => esc(m.name) + ' (' + m.age + ')').join(', ')}</div><div class="muted small">GPS ${h.lat.toFixed(4)}, ${h.lng.toFixed(4)}</div>${h.flag ? `<div class="flag">${esc(h.flag)}${h.approved ? ' · <span class="ok">Approved</span>' : ' · Waiting for review'}</div>` : ''}</div>`).join('');
}
function renderReview() {
  const q = S.households.filter(h => h.flag && !h.approved);
  const canDo = can('review') === 'full';
  $('revList').innerHTML = q.map(h => {
    const m = h.matchId ? S.households.find(x => x.id === h.matchId) : null;
    const side = (x, lbl) => x ? `<div class="tile" style="margin:0;flex:1;min-width:200px"><div class="muted small">${lbl}</div><b>${x.id} · ${esc(x.head)}</b><div class="muted small">${esc(S.villages[x.village])} · GPS ${x.lat.toFixed(4)}, ${x.lng.toFixed(4)}</div><div class="muted small">${x.members.map(mm => esc(mm.name) + ' (' + mm.age + ')').join(', ')}</div></div>` : '';
    return `<div class="tile"><div class="row"><strong>${h.id} · ${esc(h.head)}</strong><span class="muted small">${esc(S.villages[h.village])}</span></div><div class="flag">${esc(h.flag)}</div><div style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0">${side(h, 'Flagged household')}${side(m, 'Possible match')}</div>${canDo ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn sm" data-do="approve" data-a1="${h.id}" data-tip="Approve: releases this household so it counts. Only do this after checking the flag.">Approve</button><input id="rj_${h.id}" placeholder="Reason for rejecting" style="flex:1;min-width:180px" data-tip="Required. Written to the activity log with the rejection."><button class="btn ghost sm" data-do="reject" data-a1="${h.id}" data-tip="Reject: removes this household from the list. The reason is logged.">Reject</button></div>` : ''}</div>`;
  }).join('') || '<p class="empty">Nothing waiting for review.</p>';
}

// ---- Visits ----
function renderDel() {
  const d = can('del');
  $('delForm').style.display = (d === 'full' || d === 'own') ? 'block' : 'none';
  const prevW = $('delW').value, prevHH = $('delHH').value;
  const ws = d === 'own' ? S.workers.filter(w => w.id === myWorker()) : S.workers;
  $('delW').innerHTML = ws.map(w => `<option value="${w.id}" ${w.id === prevW ? 'selected' : ''}>${esc(w.name)}: ${R.trainedFor(S, w.id).map(c => S.programmes[c]).join(' + ') || 'not trained yet'}</option>`).join('');
  $('delW').disabled = d === 'own';
  const w = ws.find(x => x.id === $('delW').value) || ws[0];
  const hhs = S.households.filter(h => inMyVils(h.village));
  $('delHH').innerHTML = hhs.map(h => `<option value="${h.id}" ${h.id === prevHH ? 'selected' : ''}>${h.id} ${esc(h.head)} (${esc(S.villages[h.village])})</option>`).join('');
  const h = hhs.find(x => x.id === $('delHH').value) || hhs[0];
  const svc = $('delServices');
  if (!w || !h) svc.innerHTML = '<p class="empty">Nothing to record yet.</p>';
  else {
    const trained = R.trainedFor(S, w.id);
    const untrained = [...new Set(S.training.filter(t => t.worker === w.id && !trained.includes(t.programme)).map(t => t.programme))];
    const avail = liveServices(S, h, trained);
    const notLive = trained.filter(p => !avail.some(a => a.programme === p));
    const banner = `<div class="notice"><b>${avail.length > 1 ? 'Cross-disease visit' : 'Single-disease visit'}.</b> ${esc(w.name)} can record for ${trained.length ? trained.map(chip).join(' ') : 'no disease yet'}. Today in ${esc(S.villages[h.village])}: ${avail.length ? avail.map(a => chip(a.programme)).join(' ') : 'no live campaign'}${notLive.length ? `<br><span class="muted small">Not live here today: ${notLive.map(p => esc(S.programmes[p])).join(', ')}</span>` : ''}${untrained.length ? `<br><span class="muted small">Not trained yet, so not shown: ${untrained.map(p => esc(S.programmes[p])).join(', ')}. A worker is cleared for a disease once its training has ended.</span>` : ''}</div>`;
    const head = avail.map(a => `<th colspan="2" style="color:${COL[a.programme]}">${esc(S.programmes[a.programme])}</th>`).join('');
    const sub = avail.map(() => '<th>Dose</th><th>Registration</th>').join('');
    const rows = h.members.map((m, i) => `<tr><td>${esc(m.name)} <span class="muted small">(${m.age})</span></td>${avail.map(a => `<td><input type="checkbox" class="svc" data-m="${i}" data-p="${a.programme}" data-t="dose" data-tip="Give a ${esc(S.programmes[a.programme])} dose to ${esc(m.name)}."></td><td><input type="checkbox" class="svc" data-m="${i}" data-p="${a.programme}" data-t="info" data-tip="Register ${esc(m.name)} for ${esc(S.programmes[a.programme])}."></td>`).join('')}</tr>`).join('');
    svc.innerHTML = banner + (avail.length ? `<table><thead><tr><th>Member</th>${head}</tr><tr><th></th>${sub}</tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty">No live campaign covers this household today for your diseases.</p>');
  }
  $('delRows').innerHTML = [...S.visits].reverse().map(v => {
    const vw = S.workers.find(x => x.id === v.worker), vh = S.households.find(x => x.id === v.hh), ds = S.doses.filter(x => x.visit === v.id);
    return `<tr><td>${v.id}</td><td>${v.date}</td><td>${esc(vw ? vw.name : '')}</td><td>${esc(vh ? vh.head : '')}</td><td>${ds.length} service${ds.length === 1 ? '' : 's'}</td><td>${v.programmes.map(chip).join(' ')}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="muted">No visits yet.</td></tr>';
}

// ---- Campaign sheet and joins ----
// Set by a failed close, shown once in the campaign sheet.
let closeErr = '';
// Delivery against plan for one campaign: planned against delivered, and reached against target.
function recBlock(c) {
  const r = R.reconcile(S, c.id);
  if (!r) return '';
  return `<h3>Delivery against plan</h3>
    <p class="muted small">${c.closed ? `Closed on ${c.closed.date}. Figures are fixed at close.` : 'Open. The lead closes the campaign after it ends, and then planned is reconciled against delivered.'}</p>
    <div class="facts" style="grid-template-columns:repeat(3,1fr)">
      <div class="fact" data-tip="Doses recorded under this campaign, against the doses in its delivery plan."><small>Doses delivered against planned</small><b>${fmt(r.delivered)} of ${fmt(r.planned)}</b> (${r.pct}%)</div>
      <div class="fact" data-tip="Members with at least one dose under this campaign, against the target people in the plan."><small>People reached against target</small><b>${fmt(r.reached)} of ${fmt(r.target)}</b></div>
      <div class="fact" data-tip="Workers recruited so far, against the workers the plan needs."><small>Workers recruited</small><b>${fmt(r.workersRecruited)} of ${fmt(r.workersPlanned)}</b></div>
    </div>
    ${r.byWorker.length ? `<table><thead><tr><th>Worker</th><th>Doses</th></tr></thead><tbody>${r.byWorker.map(x => `<tr><td>${esc(x.worker)}</td><td>${fmt(x.doses)}</td></tr>`).join('')}</tbody></table>` : ''}`;
}
function planBlock(p) {
  return `<h3>Delivery plan</h3><table><tbody>
    <tr><th style="width:200px">Target people</th><td>${fmt(p.total)} (${Object.entries(p.pop).map(([v, n]) => `${esc(S.villages[v])} ${fmt(n)}`).join(', ')})</td></tr>
    <tr><th>Strategy</th><td>${esc(STRATEGY[p.strategy] || p.strategy)}</td></tr>
    <tr><th>Workers</th><td>${fmt(p.workers)} needed, with ${fmt(p.supervisors)} supervisor(s). One worker reaches ${fmt(p.pppd)} people a day.</td></tr>
    <tr><th>Training</th><td>${p.ts} to ${p.te}</td></tr>
    <tr><th>Supplies</th><td>${esc(p.commodity)}: ${p.dpp} dose(s) per person, ${fmt(p.doses)} doses at ${p.tcov}% coverage</td></tr>
    <tr><th>Age groups</th><td>${p.ages.map(a => esc(a)).join(', ')}</td></tr>
  </tbody></table>`;
}
function bookingHTML(c, accepted) {
  const mp = myProg();
  if (c.programme === mp) {
    const pend = S.participations.filter(p => p.campaign === c.id && p.status === 'pending');
    const closeBtn = c.closed ? `<p class="ok small">Closed on ${c.closed.date}.</p>`
      : (c.plan && S.today > c.end) ? `<button class="btn full" data-do="close" data-a1="${c.id}" data-tip="Close the campaign and reconcile planned against delivered doses. No doses can be recorded after this.">Close and reconcile</button>${closeErr ? `<p class="err small">${esc(closeErr)}</p>` : ''}`
      : `<p class="muted small">Closing opens after ${c.end}${c.plan ? '' : ', and needs a delivery plan'}.</p>`;
    const reqs = S.participations.filter(p => p.campaign === c.id);
    return `<div class="booking"><h2>Your campaign</h2>${closeBtn}<h3>Services requested</h3><p class="muted small">Requests to add services go to the Campaign Delivery Unit, which accepts or declines them.</p>${reqs.length ? reqs.map(p => `<div class="tile" style="margin:10px 0"><b>${esc(S.programmes[p.programme])}</b> adds ${esc(p.ctype || 'a service')}<div class="muted small">${esc(p.summary || '')}</div><span class="status ${p.status === 'accepted' ? 'ok' : 'open'}" style="margin-top:6px;display:inline-block">${p.status === 'accepted' ? 'Accepted by the CDU' : 'Waiting for the CDU'}</span></div>`).join('') : '<p class="muted small">No services requested yet.</p>'}</div>`;
  }
  if (!mp || can('join') === 'none') return '<div class="booking"><h2>View only</h2><p class="muted">Your role can view this campaign but not add services to it.</p></div>';
  const myPart = S.participations.find(p => p.campaign === c.id && p.programme === mp);
  if (myPart && myPart.status === 'pending') return `<div class="booking"><h2>Waiting for the CDU</h2><p class="muted">Your request is pending. The Campaign Delivery Unit decides whether to accept it.</p><button class="btn ghost full" data-do="withdraw" data-a1="${c.id}" data-tip="Cancel your request.">Cancel request</button></div>`;
  if (accepted.some(p => p.programme === mp)) return `<div class="booking"><h2>You're adding services here</h2><p class="muted">Accepted by the Campaign Delivery Unit.</p><button class="btn ghost full" data-do="withdraw" data-a1="${c.id}" data-tip="Remove your service from this campaign.">Withdraw</button></div>`;
  if (S.today > c.cutoff) return `<div class="booking"><h2>Closed to adding services</h2><p class="muted">The opt-in cut-off was ${c.cutoff}.</p></div>`;
  const vilChecks = c.villages.map(v => `<label data-tip="Serve ${esc(S.villages[v])} under this campaign."><input type="checkbox" class="jV" value="${v}" checked>${esc(S.villages[v])}</label>`).join('');
  return `<div class="booking" id="jForm">
    <h2>Add ${esc(S.programmes[mp])} to this campaign</h2>
    <p class="muted small">Your services join the campaign the lead set up. No new campaign is created.</p>
    <div class="field"><label>Shared dates</label><div>${c.start} to ${c.end}</div></div>
    <div class="field"><label>Your service</label><select id="jType" data-tip="The activity your programme adds to this campaign.">${S.ctypes.map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
    <div class="field"><label>Villages you will serve</label><div class="vils">${vilChecks}</div></div>
    <div class="field"><label>Attributes you will collect</label><div class="vils">${S.attributes.map(a => `<label data-tip="In the registry, added by ${esc(S.programmes[a.addedBy] || a.addedBy)}."><input type="checkbox" class="jA" value="${esc(a.name)}">${esc(a.name)}</label>`).join('')}</div>
      <input type="text" id="jNew" placeholder="New attributes, comma-separated" data-tip="Attributes not yet in the registry. They are added under your programme, for other programmes to see."></div>
    <div class="two">
      <div class="field"><label>Doses per person</label><input type="number" id="jDpp" min="0" step="1" value="1" data-tip="Doses each target person needs from your service."></div>
      <div class="field"><label>Commodity</label><input type="text" id="jCom" value="${esc(R.DEFAULT_COMMODITY[mp] || '')}" data-tip="The stock item your doses come from."></div>
    </div>
    <div class="two">
      <div class="field"><label>Extra minutes per person</label><input type="number" id="jAdd" min="0" step="0.5" value="0.5" data-tip="Minutes your service adds to each person's visit, on top of the lead's pace."></div>
      <div class="field"><label>Training days for new workers</label><input type="number" id="jTrain" min="0" step="1" value="5" data-tip="Days of training a new worker needs for your programme."></div>
    </div>
    <div class="field"><label>Target coverage (%)</label><input type="number" id="jTcov" min="1" max="100" value="${c.plan ? c.plan.tcov : 90}" data-tip="Share of target people you aim to reach."></div>
    <div class="panel" id="joinPanel" data-tip="Shows what happens if you ask to join. Updates as you change the form."></div>
    <button class="btn full" id="jBtn" data-do="join" data-a1="${c.id}" data-tip="Ask the CDU to add your service. The CDU accepts or declines.">Ask to join</button>
  </div>`;
}
function openCamp(id) {
  const c = S.campaigns.find(x => x.id === id); if (!c) return;
  const accepted = S.participations.filter(p => p.campaign === c.id && p.status === 'accepted');
  const progs = [c.programme, ...accepted.map(p => p.programme)];
  const hhs = S.households.filter(h => c.villages.includes(h.village));
  const st = statusOf(S, c, myProg(), canJoin());
  $('modalBody').innerHTML = `
    <div class="sheet-grid">
      <div>
        <div class="muted small">Campaign ${c.id} · <span class="status ${st.cls}">${st.label}</span></div>
        <h2 style="font-size:24px;margin-top:6px">${esc(S.programmes[c.programme])} · ${esc(c.ctype)}</h2>
        <div style="margin:8px 0">${progs.length > 1 ? `<span class="tag dark">Integrated: ${progs.length} programmes</span>` : '<span class="tag">Single programme</span>'}</div>
        ${tl(c, true)}
        <div class="facts">
          <div class="fact" data-tip="The programme that published this campaign and leads it."><small>Lead programme</small>${esc(S.programmes[c.programme])}</div>
          <div class="fact" data-tip="First and last day of the campaign."><small>Dates</small>${c.start} to ${c.end}</div>
          <div class="fact" data-tip="Last day other programmes can add services. After this, adding is closed."><small>Opt-in closes</small>${c.cutoff}${S.today > c.cutoff ? ' (passed)' : ''}</div>
          <div class="fact" data-tip="Services added to this campaign by other programmes."><small>Services added</small>${accepted.map(p => `<span class="tag">${esc(S.programmes[p.programme])}${p.ctype ? ' · ' + esc(p.ctype) : ''}</span>`).join('') || '<span class="muted">None yet</span>'}</div>
        </div>
        <h3>Where</h3>
        <p>${c.villages.map(v => esc(pathOf(S, v))).join('<br>')}</p>
        ${c.plan ? planBlock(c.plan) + recBlock(c) : '<p class="muted small">No delivery plan was recorded for this campaign.</p>'}
        <h3>Households in these villages</h3>
        <p class="muted small">${hhs.length} household${hhs.length === 1 ? '' : 's'}. See the Coverage tab for who has been reached.</p>
      </div>
      <aside>${bookingHTML(c, accepted)}</aside>
    </div>`;
  $('modal').style.display = 'flex';
  closeErr = '';
  if ($('jForm')) updJoin(c.id);
  applyTips();
}
const closeModal = () => { $('modal').style.display = 'none'; };
function joinInput() {
  const fresh = $('jNew') ? $('jNew').value.split(',').map(s => s.trim()).filter(Boolean) : [];
  return {
    vils: [...document.querySelectorAll('.jV:checked')].map(x => x.value),
    ctype: $('jType') ? $('jType').value : '',
    attrs: [...document.querySelectorAll('.jA:checked')].map(x => x.value),
    newAttrs: fresh,
    dpp: $('jDpp') ? $('jDpp').value : undefined,
    commodity: $('jCom') ? $('jCom').value : undefined,
    addMin: $('jAdd') ? $('jAdd').value : undefined,
    trainDays: $('jTrain') ? $('jTrain').value : undefined,
    tcov: $('jTcov') ? $('jTcov').value : undefined
  };
}
function updJoin(cid) {
  const c = S.campaigns.find(x => x.id === cid); if (!c || !$('jForm')) return;
  const p = R.joinPlan(S, c, myProg(), joinInput());
  $('joinPanel').innerHTML = (p.errs.length ? `<ul class="errs">${p.errs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '') + `<strong>If you ask to join</strong><ul>${p.lines.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  $('jBtn').disabled = p.errs.length > 0;
}

// ---- Publish ----
const AGES = ['Under 5', '5 to 14', '15 and over'];
function openPublish() {
  const progs = myProg() ? [myProg()] : Object.keys(S.programmes);
  $('modalBody').innerHTML = `
    <div class="sheet-grid">
      <div id="planForm">
        <h2>Publish a campaign</h2>
        <p class="muted">You set where, when and how the campaign is delivered. Other programmes can add their services until the cut-off. The Campaign Delivery Unit uses this plan to recruit workers and plan supplies.</p>
        <h3 class="step-h">1. Basics</h3>
        <div class="two">
          <div class="field"><label>Lead programme</label><select id="pubProg" ${progs.length === 1 ? 'disabled' : ''} data-tip="The disease this campaign is for.">${progs.map(p => `<option value="${p}">${esc(S.programmes[p])}</option>`).join('')}</select></div>
          <div class="field"><label>Campaign type</label><select id="pubType" data-tip="The kind of activity the campaign runs.">${S.ctypes.map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
        </div>
        <h3 class="step-h">2. Villages and target people</h3>
        <p class="muted small">Target people are counted from the household register. A village can only be chosen once households are enumerated there.</p>
        ${Object.entries(S.villages).map(([k, v]) => `<div class="vrow"><label><input type="checkbox" class="pubV" value="${k}"> ${esc(v)}</label><span class="muted small" data-tip="People on the household register in ${esc(v)}. This is the target for a campaign that includes this village.">${fmt(R.registerPop(S, [k])[k])} people on the register</span></div>`).join('')}
        <h3 class="step-h">3. Dates</h3>
        <div class="two">
          <div class="field"><label>Training starts</label><input type="date" id="trainStart"></div>
          <div class="field"><label>Training ends</label><input type="date" id="trainEnd" data-tip="Must finish before the campaign starts."></div>
          <div class="field"><label>Campaign starts</label><input type="date" id="pubStart"></div>
          <div class="field"><label>Campaign ends</label><input type="date" id="pubEnd"></div>
        </div>
        <div class="field"><label>Opt-in cut-off</label><input type="date" id="pubCut" data-tip="Last day other programmes can add services. Must be on or before the campaign start."></div>
        <h3 class="step-h">4. Delivery</h3>
        <div class="field"><label>Delivery strategy</label><select id="strategy">${Object.entries(STRATEGY).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
        <div class="two">
          <div class="field"><label>People one worker reaches per day</label><input type="number" min="1" id="pppd" value="60"></div>
          <div class="field"><label>Workers per supervisor</label><input type="number" min="1" id="sratio" value="10"></div>
        </div>
        <h3 class="step-h">5. Supplies and targets</h3>
        <div class="two">
          <div class="field"><label>Commodity</label><input type="text" id="commodity" value="Commodity to be confirmed"></div>
          <div class="field"><label>Doses per person</label><input type="number" min="0" step="0.5" id="dpp" value="1"></div>
          <div class="field"><label>Target coverage (%)</label><input type="number" min="1" max="100" id="tcov" value="90"></div>
        </div>
        <div class="field"><label>Age groups</label>
          <div class="agrow">${AGES.map((a, i) => `<label><input type="checkbox" class="ag" value="${esc(a)}" ${i < 2 ? 'checked' : ''}>${esc(a)}</label>`).join('')}</div>
        </div>
        <div id="pubMsg" style="margin:12px 0"></div>
        <button class="btn full" id="pubGo" data-tip="Publish this campaign and its delivery plan.">Publish campaign</button>
      </div>
      <aside>
        <div class="booking">
          <h2>What the Campaign Delivery Unit receives</h2>
          <p class="muted small">Updates as you fill in the form.</p>
          <div class="panel" id="planSummary"></div>
        </div>
      </aside>
    </div>`;
  $('modal').style.display = 'flex';
  updPlan();
  applyTips();
}
function publishInput() {
  const vils = [...document.querySelectorAll('.pubV:checked')].map(x => x.value);
  return {
    prog: $('pubProg').value, type: $('pubType').value, vils,
    start: $('pubStart').value, end: $('pubEnd').value, cut: $('pubCut').value,
    ts: $('trainStart').value, te: $('trainEnd').value,
    pppd: Number($('pppd').value) || 0, ratio: Number($('sratio').value) || 0,
    dpp: Number($('dpp').value), tcov: Number($('tcov').value),
    ages: [...document.querySelectorAll('.ag:checked')].map(x => x.value),
    strategy: $('strategy').value, commodity: $('commodity').value
  };
}
function updPlan() {
  const f = publishInput();
  const { errs, plan: p } = R.validatePlan(S, f);
  $('pubGo').disabled = errs.length > 0;
  $('planSummary').innerHTML = (errs.length ? `<ul class="errs">${errs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '') + `<strong>If you publish</strong><ul>
    <li>${esc(S.programmes[f.prog])} ${esc(f.type)} across ${plural(f.vils.length, 'village')}: ${fmt(p.total)} target people.</li>
    <li>Runs ${p.days || 0} day${p.days === 1 ? '' : 's'}, ${f.start || '?'} to ${f.end || '?'}. Training ${p.ts || '?'} to ${p.te || '?'}.</li>
    <li>Workers needed: <b>${fmt(p.workers)}</b>, with ${fmt(p.supervisors)} supervisor${p.supervisors === 1 ? '' : 's'}. Strategy: ${esc(STRATEGY[p.strategy] || '')}.</li>
    <li>Supplies: ${esc(p.commodity || '?')}, ${p.dpp || 0} dose${p.dpp === 1 ? '' : 's'} per person, ${fmt(p.doses)} doses at ${p.tcov || 0}% coverage.</li>
    <li>Other programmes can add services until ${f.cut || '?'}.</li></ul>`;
}

// ---- Enumeration form ----
function saveHH() {
  const res = R.saveHousehold(S, {
    village: $('enV').value, head: $('enHead').value.trim(), members: R.parseMembers($('enMem').value),
    lat: parseFloat($('enLat').value), lng: parseFloat($('enLng').value)
  }, { override: $('enOverride').checked, actor: ACT });
  if (res.error) { $('enMsg').innerHTML = `<span class="${res.warns ? 'warn' : 'err'}">${esc(res.error)}</span>`; return; }
  S = res.state; save(); render();
}

// ---- Visit form ----
function recordVisit() {
  const boxes = [...document.querySelectorAll('.svc:checked')];
  const res = R.recordVisit(S, {
    workerId: $('delW').value, hhId: $('delHH').value, actor: ACT,
    selections: boxes.map(b => ({ m: +b.dataset.m, p: b.dataset.p, t: b.dataset.t }))
  });
  if (res.error) { $('delMsg').innerHTML = `<span class="err">${esc(res.error)}</span>`; return; }
  S = res.state; save(); render();
  $('delMsg').innerHTML = `<span class="ok">Recorded visit ${res.visit}: ${res.services} service${res.services === 1 ? '' : 's'} across ${res.diseases} disease${res.diseases === 1 ? '' : 's'}.</span>`;
}

// ---- Scope on every tab ----
// ---- Render ----
function render() {
  renderEntry(); renderNav(); renderScope();
  renderCal(); renderHome(); renderCentral();
  renderEnum(); renderReview(); renderDel(); renderCoverage(); renderPayments();
  $('today').value = S.today;
  $('pubBtn').style.display = (TAB !== 'entry' && can('cal') === 'full') ? 'inline-block' : 'none';
  $('switchBtn').style.display = TAB === 'entry' ? 'none' : 'inline-block';
  showTab(); applyTips(); setHdr();
  ensureCalMap(); ensureCovMap();
}
function setHdr() {
  const h = document.querySelector('header.top');
  if (h) document.documentElement.style.setProperty('--hdr', h.offsetHeight + 'px');
}

// ---- Hover explanations ----
const HEAD_TIPS = { Village: 'The village.', Household: 'The household and its head.', Member: 'A household member.', Status: 'Covered when this member has a dose from the programme in view.', 'Covered by': 'Programmes that have given this member a dose.', Members: 'Members in the household.', Covered: 'Members with a dose from the programme in view.', Households: 'Households in the village.', 'Fully covered': 'Every member has a dose from the programme in view.', 'Partly covered': 'Some members have a dose.', 'Not covered': 'No member has a dose.', Worker: 'The health worker paid.', Programme: 'The programme the work was done for.', Doses: 'Dose deliveries this worker recorded.', Registrations: 'Registrations this worker recorded.', Amount: 'Doses times the dose rate, plus registrations times the registration rate. Rates are placeholders.' };
function applyTips() {
  document.querySelectorAll('#covTable th,#payBody th').forEach(th => { const t = HEAD_TIPS[th.textContent.trim()]; if (t) th.dataset.tip = t; });
  document.querySelectorAll('.covSeg button').forEach(b => b.dataset.tip = { ind: 'Coverage for each member, one row per person.', hh: 'Coverage for each household, one row per household.', vil: 'Share of households covered, one row per village.', x: 'Household reach across every disease in view.' }[b.dataset.v]);
}
const tipEl = $('tip');
function showTip(t) {
  tipEl.textContent = t.dataset.tip; tipEl.style.display = 'block';
  const r = t.getBoundingClientRect();
  tipEl.style.left = Math.min(window.innerWidth - 316, Math.max(8, r.left)) + 'px';
  const below = r.bottom + 10;
  tipEl.style.top = (below + tipEl.offsetHeight > window.innerHeight ? Math.max(8, r.top - tipEl.offsetHeight - 10) : below) + 'px';
}
const hideTip = () => { tipEl.style.display = 'none'; };
document.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t && t.dataset.tip) showTip(t); else hideTip(); });
document.addEventListener('mouseout', e => { const t = e.target.closest && e.target.closest('[data-tip]'); const rt = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('[data-tip]') : null; if (t && t !== rt) hideTip(); });
document.addEventListener('focusin', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t && t.dataset.tip) showTip(t); });
document.addEventListener('focusout', hideTip);
document.addEventListener('scroll', hideTip, true);

// ---- Actions: one table of named actions, used by every button and card ----
const DO = {
  act: k => {
    if (k === 'field' && $('fieldWorker')) FIELD_WORKER = $('fieldWorker').value;
    ACT = k; TAB = tabsFor()[0][0]; render();
  },
  entry: () => { TAB = 'entry'; render(); },
  tab: t => { TAB = t; render(); },
  publish: () => openPublish(),
  approve: id => act(R.approveHousehold(S, id, ACT)),
  reject: id => {
    const i = document.getElementById('rj_' + id);
    const reason = i ? i.value : '';
    if (!reason.trim()) { if (i) i.style.borderColor = '#B91900'; return; }
    act(R.rejectHousehold(S, id, reason, ACT));
  },
  decide: (pid, ok) => {
    const ackBox = $('ack_' + pid);
    const res = R.decideJoin(S, pid, ok === '1', ACT, { acknowledged: !!(ackBox && ackBox.checked) });
    if (res.error) { MSG.join = res.error; return render(); }
    S = res.state; MSG.join = ''; save(); render();
  },
  split: () => {
    const a = $('spA').value, b = $('spB').value;
    const res = R.recordSplit(S, { village: $('spV').value, lead: $('spL').value, between: [a, b], agreedBy: $('spAgree').checked ? [a, b] : [] }, ACT);
    if (res.error) { MSG.join = res.error; return render(); }
    S = res.state; MSG.join = ''; save(); render();
  },
  withdraw: cid => { if (act(R.withdraw(S, cid, myProg(), ACT)) === null) openCamp(cid); },
  close: cid => {
    const res = R.closeCampaign(S, cid, ACT);
    if (res.error) { closeErr = res.error; openCamp(cid); return; }
    S = res.state; save(); render(); openCamp(cid);
  },
  train: () => {
    const res = R.recordTraining(S, { workerId: $('trW').value, programme: $('trP').value, start: $('trS').value, end: $('trE').value, actor: ACT });
    if (res.error) { MSG.train = res.error; return render(); }
    S = res.state; MSG.train = ''; save(); render();
  },
  receive: () => {
    const res = R.receiveStock(S, $('stC').value, $('stQ').value, ACT);
    if (res.error) { MSG.stock = res.error; return render(); }
    S = res.state; MSG.stock = ''; save(); render();
  },
  join: cid => {
    const res = R.requestJoin(S, cid, myProg(), joinInput(), ACT);
    if (res.error) { $('joinPanel').innerHTML = `<ul class="errs"><li>${esc(res.error)}</li></ul>`; return; }
    S = res.state; save(); render(); openCamp(cid);
  }
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-do]');
  if (el) { if (el.disabled) return; const f = DO[el.dataset.do]; if (f) f(el.dataset.a1, el.dataset.a2); return; }
  const cardEl = e.target.closest('[data-cid]');
  if (cardEl && !e.target.closest('button,select,input,label,a')) { openCamp(cardEl.dataset.cid); return; }
  if (cardEl && e.target.closest('button')) { openCamp(cardEl.dataset.cid); return; }
  if (e.target.id === 'modal') closeModal();
  if (e.target.closest('#modalClose')) closeModal();
  if (e.target.closest('#pubGo')) { const r = R.publishCampaign(S, publishInput(), ACT); if (r.error) { $('pubMsg').innerHTML = `<span class="err">${esc(r.error)}</span>`; return; } S = r.state; save(); closeModal(); render(); return; }
  if (e.target.closest('#enSave')) return saveHH();
  if (e.target.closest('#delGo')) return recordVisit();
  if (e.target.closest('#calPrev')) { if (calView === 'list') { calY--; return renderCal(); } calM--; if (calM < 0) { calM = 11; calY--; } return renderCal(); }
  if (e.target.closest('#calNext')) { if (calView === 'list') { calY++; return renderCal(); } calM++; if (calM > 11) { calM = 0; calY++; } return renderCal(); }
  if (e.target.closest('#calToday')) { const [y, m] = S.today.split('-').map(Number); calY = y; calM = m - 1; return renderCal(); }
  if (e.target.closest('#resetBtn')) { S = R.seed(); save(); render(); return; }
  const vb = e.target.closest('#calViewSeg button'); if (vb) { calView = vb.dataset.v; return renderCal(); }
  const ab = e.target.closest('#calAreaSeg button'); if (ab) { calArea = ab.dataset.a === '1'; return renderCal(); }
  const cb = e.target.closest('.covSeg button'); if (cb) { covV = cb.dataset.v; return renderCoverage(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'today') { S.today = t.value; save(); render(); return; }
  if (t.id === 'calF') { calF = t.value; return renderCal(); }
  if (t.id === 'fGeo') { fGeo = t.value; return renderCentral(); }
  if (t.id === 'fType') { fType = t.value; return renderCentral(); }
  if (t.id === 'covSel') { covSel = t.value; return renderCoverage(); }
  if (t.id === 'paySel') { paySel = t.value; return renderPayments(); }
  if (t.id === 'delW' || t.id === 'delHH') return renderDel();
  if (t.dataset.ch === 'recruit') {
    const r = R.setRecruited(S, t.dataset.a1, t.value, ACT);
    return act(r);
  }
  if (t.closest && t.closest('#jForm')) { const c = S.campaigns.find(x => x.id === (document.getElementById('jBtn') || {}).dataset?.a1); if (c) updJoin(c.id); }
  if (t.closest && t.closest('#planForm')) updPlan();
});
document.addEventListener('input', e => {
  if (e.target.closest && e.target.closest('#jForm')) { const b = $('jBtn'); if (b) updJoin(b.dataset.a1); }
  if (e.target.closest && e.target.closest('#planForm')) updPlan();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
window.addEventListener('resize', () => { setHdr(); if (calLeaf) calLeaf.invalidateSize(); if (covLeaf) covLeaf.invalidateSize(); });

$('today').value = S.today;
render();
