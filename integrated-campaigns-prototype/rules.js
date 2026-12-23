// rules.js: the rules of the integrated campaigns prototype.
// Pure functions only: no DOM, no storage, no globals. Every change returns a new state
// (or an error), so the rules can be tested with `node --test`.

export const DAY = 86400000;
export const dn = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
export const isoOf = x => new Date(x * DAY).toISOString().slice(0, 10);

export const COL = { smc: '#C84C0E', polio: '#0B4B66', bednets: '#00703C' };
export const STRATEGY = { cdd: 'Community-directed distribution', house: 'House to house (health workers)', fixed: 'Fixed distribution points' };
export const RATES = { smc: { dose: 2, info: 0.5 }, polio: { dose: 1.5, info: 0.5 }, bednets: { dose: 3, info: 0.5 } };

export function seed() {
  return {
    today: '2027-01-10',
    programmes: { smc: 'Malaria SMC', polio: 'Polio', bednets: 'Bednets' },
    villages: { A: 'Village A', B: 'Village B', K: 'Kasama', M: 'Mansa', Sa: 'Samfya', Ch: 'Chinsali' },
    units: [
      { id: 'D', name: 'Test district', level: 'District', parent: null },
      { id: 'W1', name: 'Ward 1', level: 'Ward', parent: 'D' },
      { id: 'W2', name: 'Ward 2', level: 'Ward', parent: 'D' },
      { id: 'A', name: 'Village A', level: 'Village', parent: 'W1' },
      { id: 'B', name: 'Village B', level: 'Village', parent: 'W2' },
      { id: 'K', name: 'Kasama', level: 'Village', parent: 'D' },
      { id: 'M', name: 'Mansa', level: 'Village', parent: 'D' },
      { id: 'Sa', name: 'Samfya', level: 'Village', parent: 'D' },
      { id: 'Ch', name: 'Chinsali', level: 'Village', parent: 'D' }
    ],
    ctypes: ['Drug administration', 'Vaccination', 'Vector control'],
    workers: [
      { id: 'W1', name: 'Grace (SMC cadre)' },
      { id: 'W2', name: 'Joseph (bednet and SMC cadre)' }
    ],
    // A worker is cleared for a programme only after a training record for it has ended.
    training: [
      { id: 'T1', worker: 'W1', programme: 'smc', start: '2026-12-01', end: '2027-01-04' },
      { id: 'T2', worker: 'W1', programme: 'polio', start: '2026-12-01', end: '2027-01-04' },
      { id: 'T3', worker: 'W2', programme: 'bednets', start: '2026-12-01', end: '2027-01-04' },
      { id: 'T4', worker: 'W2', programme: 'smc', start: '2026-12-01', end: '2027-01-04' },
      { id: 'T5', worker: 'W2', programme: 'polio', start: '2027-01-11', end: '2027-01-14' }
    ],
    // Commodities on hand at the focal store. A dose can only be issued from stock.
    stock: [{ commodity: 'Drug', qty: 200 }],
    campaigns: [
      { id: 'C1', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['A', 'B'], start: '2027-01-05', end: '2027-01-20', cutoff: '2027-01-08' },
      { id: 'C2', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['A'], start: '2027-01-08', end: '2027-01-25', cutoff: '2027-01-15' },
      { id: 'C3', programme: 'bednets', ctype: 'Vector control', createdBy: 'camp', villages: ['B'], start: '2027-01-08', end: '2027-02-02', cutoff: '2027-01-20' },
      { id: 'C4', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['B'], start: '2027-02-01', end: '2027-02-14', cutoff: '2027-01-28' },
      { id: 'C5', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['A', 'B'], start: '2027-02-10', end: '2027-02-24', cutoff: '2027-02-05' },
      { id: 'C6', programme: 'bednets', ctype: 'Vector control', createdBy: 'camp', villages: ['A'], start: '2027-03-01', end: '2027-03-15', cutoff: '2027-02-20' },
      { id: 'C7', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['K'], start: '2027-01-20', end: '2027-02-03', cutoff: '2027-01-18' },
      { id: 'C8', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['M', 'Sa'], start: '2027-01-25', end: '2027-02-08', cutoff: '2027-01-22' },
      { id: 'C9', programme: 'bednets', ctype: 'Vector control', createdBy: 'camp', villages: ['Ch'], start: '2027-02-05', end: '2027-02-20', cutoff: '2027-02-01' },
      { id: 'C10', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['M'], start: '2027-02-15', end: '2027-03-01', cutoff: '2027-02-10' },
      { id: 'C11', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['Ch', 'K'], start: '2027-03-05', end: '2027-03-20', cutoff: '2027-02-28' },
      { id: 'C12', programme: 'bednets', ctype: 'Vector control', createdBy: 'camp', villages: ['Sa'], start: '2027-03-10', end: '2027-03-25', cutoff: '2027-03-03' },
      { id: 'C13', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['K', 'Ch'], start: '2027-03-12', end: '2027-03-26', cutoff: '2027-03-06' },
      { id: 'C14', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['M'], start: '2027-01-12', end: '2027-01-22', cutoff: '2027-01-09' }
    ],
    participations: [
      { id: 'P1', campaign: 'C1', programme: 'bednets', status: 'pending', villages: ['B'], ctype: 'Vector control', summary: 'Bednets asks to add its Vector control service to C1 in Village B, on the shared dates.' }
    ],
    visits: [],
    households: [
      { id: 'H1', village: 'A', head: 'Mary Banda', members: [{ name: 'Mary Banda', age: 34 }, { name: 'Tom Banda', age: 6 }], lat: -12.9700, lng: 28.6300, flag: '', approved: false },
      { id: 'H2', village: 'A', head: 'Peter Phiri', members: [{ name: 'Peter Phiri', age: 40 }], lat: -12.9702, lng: 28.6302, flag: '', approved: false },
      { id: 'H3', village: 'B', head: 'Ruth Zulu', members: [{ name: 'Ruth Zulu', age: 28 }, { name: 'Ann Zulu', age: 3 }], lat: -12.9800, lng: 28.6400, flag: '', approved: false },
      { id: 'H4', village: 'K', head: 'Grace Mulenga', members: [{ name: 'Grace Mulenga', age: 31 }, { name: 'John Mulenga', age: 8 }], lat: -10.2140, lng: 31.1830, flag: '', approved: false },
      { id: 'H5', village: 'K', head: 'Edward Chanda', members: [{ name: 'Edward Chanda', age: 45 }], lat: -10.2170, lng: 31.1860, flag: '', approved: false },
      { id: 'H6', village: 'M', head: 'Agnes Bwalya', members: [{ name: 'Agnes Bwalya', age: 29 }, { name: 'Mercy Bwalya', age: 4 }], lat: -11.2000, lng: 28.8800, flag: '', approved: false },
      { id: 'H7', village: 'M', head: 'Joseph Kapwepwe', members: [{ name: 'Joseph Kapwepwe', age: 52 }], lat: -11.2030, lng: 28.8830, flag: '', approved: false },
      { id: 'H8', village: 'Sa', head: 'Lydia Sakala', members: [{ name: 'Lydia Sakala', age: 36 }, { name: 'Brian Sakala', age: 10 }], lat: -11.3600, lng: 29.5500, flag: '', approved: false },
      { id: 'H9', village: 'Sa', head: 'Moses Tembo', members: [{ name: 'Moses Tembo', age: 61 }], lat: -11.3620, lng: 29.5520, flag: '', approved: false },
      { id: 'H10', village: 'Ch', head: 'Esther Mwansa', members: [{ name: 'Esther Mwansa', age: 25 }], lat: -10.5500, lng: 32.0700, flag: '', approved: false },
      { id: 'H11', village: 'Ch', head: 'Peter Lungu', members: [{ name: 'Peter Lungu', age: 40 }, { name: 'Ruth Lungu', age: 38 }], lat: -10.5530, lng: 32.0730, flag: '', approved: false }
    ],
    doses: [{ id: 'D1', hh: 'H1', member: 'Tom Banda', programme: 'smc', worker: 'W1', type: 'dose', date: '2027-01-06', campaign: 'C1' }],
    log: []
  };
}

export function addLog(S, actor, text) {
  S.log = S.log || [];
  S.log.push({ actor, text, date: S.today });
  if (S.log.length > 200) S.log.shift();
}

export const isLive = (S, c) => !!c && !c.closed && S.today >= c.start && S.today <= c.end;

export function nextId(S) {
  return 'C' + (Math.max(0, ...S.campaigns.map(x => +x.id.slice(1))) + 1);
}

// Is village vid inside unit uid (directly or through its parents)?
export function unitUnder(S, vid, uid) {
  if (!uid) return true;
  let u = S.units.find(x => x.id === vid);
  while (u) {
    if (u.id === uid) return true;
    u = S.units.find(x => x.id === u.parent);
  }
  return false;
}

export function pathOf(S, vid) {
  const names = [];
  let u = S.units.find(x => x.id === vid);
  while (u) { names.unshift(u.name); u = S.units.find(x => x.id === u.parent); }
  return names.join(' > ');
}

export function dist(a, b) {
  const R = 6371000, t = x => x * Math.PI / 180;
  const dLa = t(b.lat - a.lat), dLo = t(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Services a household can receive today: one per programme, from the programme's own live
// campaign, or from an accepted join that covers the household's village.
export function liveServices(S, h, progs) {
  return progs.map(p => {
    const own = S.campaigns.find(c => isLive(S, c) && c.programme === p && c.villages.includes(h.village));
    if (own) return { programme: p, campaign: own.id };
    const j = S.participations.find(x => x.status === 'accepted' && x.programme === p && (x.villages || []).includes(h.village) && isLive(S, S.campaigns.find(c => c.id === x.campaign)));
    return j ? { programme: p, campaign: j.campaign } : null;
  }).filter(Boolean);
}

// What a programme sees on a campaign card.
export function statusOf(S, c, my, canJoin) {
  if (my && c.programme === my) return { label: 'Your programme leads', cls: 'ok' };
  if (my && S.participations.some(p => p.campaign === c.id && p.programme === my && p.status === 'accepted')) return { label: "You're joining", cls: 'ok' };
  if (my && S.participations.some(p => p.campaign === c.id && p.programme === my && p.status === 'pending')) return { label: 'Join pending', cls: 'open' };
  if (S.today > c.cutoff) return { label: 'Closed to joining', cls: '' };
  if (my && canJoin) return { label: 'Open to join', cls: 'open' };
  return { label: 'Joining open', cls: '' };
}

export function parseMembers(t) {
  return t.split(';').map(x => x.trim()).filter(Boolean).map(x => {
    const [n, a] = x.split(':').map(y => (y || '').trim());
    return { name: n, age: Number(a) };
  }).filter(m => m.name && !isNaN(m.age));
}

// ---- Households ----

// Flags a new household against the register: same head name in the same village, or a house within 30 m.
export function checkHousehold(S, { village, head, lat, lng }) {
  const norm = s => s.toLowerCase().replace(/\s+/g, ' ');
  const same = S.households.find(x => x.village === village && norm(x.head) === norm(head));
  const near = S.households.find(x => x.village === village && dist(x, { lat, lng }) < 30);
  const warns = [];
  if (same) warns.push(`Possible duplicate of ${same.id} (same head name in this village).`);
  if (near && near !== same) warns.push(`Within 30 m of ${near.id}.`);
  return { warns, matchId: (same || near || {}).id || null };
}

export function saveHousehold(S, form, { override = false, actor }) {
  const { village, head, members, lat, lng } = form;
  if (!head || !members.length || isNaN(lat) || isNaN(lng)) return { error: 'Head, at least one member as Name:age, and GPS are required.' };
  const { warns, matchId } = checkHousehold(S, form);
  if (warns.length && !override) return { error: warns.join(' ') + ' Tick "Reviewed, save anyway" to save.', warns };
  const next = structuredClone(S);
  const id = 'H' + (next.households.length + 1);
  next.households.push({ id, village, head, members, lat, lng, flag: warns.join(' '), approved: false, matchId });
  addLog(next, actor, `saved ${id} in ${S.villages[village]}${warns.length ? ' (flagged for review)' : ''}`);
  return { state: next, id };
}

// ---- Workers, training and stock ----

export const isTrained = (S, wid, p) => S.training.some(t => t.worker === wid && t.programme === p && t.end <= S.today);
export const trainedFor = (S, wid) => [...new Set(S.training.filter(t => t.worker === wid && t.end <= S.today).map(t => t.programme))];

export function recordTraining(S, { workerId, programme, start, end, actor }) {
  const w = S.workers.find(x => x.id === workerId);
  if (!w) return { error: 'Choose a worker.' };
  if (!S.programmes[programme]) return { error: 'Choose a programme.' };
  if (!start || !end) return { error: 'Enter training start and end dates.' };
  if (start > end) return { error: 'Training end must be on or after its start.' };
  const next = structuredClone(S);
  const id = 'T' + (next.training.length + 1);
  next.training.push({ id, worker: workerId, programme, start, end });
  addLog(next, actor, `training ${id}: ${w.name} for ${S.programmes[programme]}, ${start} to ${end}`);
  return { state: next, id };
}

export function receiveStock(S, commodity, qty, actor) {
  const name = (commodity || '').trim();
  const n = Math.floor(Number(qty));
  if (!name) return { error: 'Enter the commodity.' };
  if (!(n > 0)) return { error: 'Enter a quantity above zero.' };
  const next = structuredClone(S);
  const st = next.stock.find(x => x.commodity === name);
  if (st) st.qty += n; else next.stock.push({ commodity: name, qty: n });
  addLog(next, actor, `received ${n} ${name}`);
  return { state: next };
}

// The commodity a campaign's doses come from, if it has a plan.
export const commodityOf = (S, cid) => ((S.campaigns.find(c => c.id === cid) || {}).plan || {}).commodity || null;

// Warning at publish time: does what is on hand cover the planned doses?
export function stockWarning(S, plan) {
  const st = S.stock.find(x => x.commodity === plan.commodity);
  const have = st ? st.qty : 0;
  return have < plan.doses ? `Warning: ${have} ${plan.commodity} on hand; this plan needs ${plan.doses}.` : null;
}

// ---- Joins: a joining programme adds its service to the lead's campaign. No parallel campaign. ----

export function joinPlan(S, c, mp, { vils = [], ctype = '' }) {
  const errs = [], lines = [];
  const prog = S.programmes[mp];
  if (c.programme === mp) errs.push('Your programme leads this campaign.');
  if (S.today > c.cutoff) errs.push(`The opt-in cut-off was ${c.cutoff}.`);
  if (!vils.length) errs.push('Choose at least one village.');
  if (vils.some(v => !c.villages.includes(v))) errs.push('Villages must be among the lead campaign\'s villages.');
  const clash = S.campaigns.filter(x => x.programme === mp && x.id !== c.id && x.villages.some(v => vils.includes(v)) && x.start <= c.end && x.end >= c.start);
  const clashP = S.participations.filter(p => p.programme === mp && p.campaign !== c.id && (p.villages || []).some(v => vils.includes(v)) && (() => {
    const k = S.campaigns.find(y => y.id === p.campaign);
    return !!k && k.start <= c.end && k.end >= c.start;
  })());
  const days = dn(c.cutoff) - dn(S.today);
  const vnames = vils.map(v => S.villages[v]).join(', ') || 'no villages yet';
  lines.push(`${prog} adds its ${ctype || 'service'} to ${c.id} in ${vnames}, on the campaign's shared dates ${c.start} to ${c.end}.`);
  lines.push('No new campaign is created. Your services sit inside the lead campaign.');
  if (clash.length || clashP.length) lines.push(`Warning: ${prog} already runs ${[...clash.map(x => x.id), ...clashP.map(p => p.campaign)].join(', ')} in these villages on overlapping dates.`);
  lines.push(`${S.programmes[c.programme]} accepts or declines. Until then the join is pending.`);
  lines.push(`Once accepted, your workers can record visits for ${prog} in these villages from ${c.start}.`);
  lines.push(`Opt-in closes ${c.cutoff}${days >= 0 ? ` (${days} day${days === 1 ? '' : 's'} left)` : ''}.`);
  return { errs, lines, vils, ctype };
}

export function requestJoin(S, cid, mp, form, actor) {
  const c = S.campaigns.find(x => x.id === cid);
  if (!c) return { error: 'No such campaign.' };
  const plan = joinPlan(S, c, mp, form);
  if (plan.errs.length) return { error: plan.errs[0], errs: plan.errs };
  const next = structuredClone(S);
  const id = 'P' + (next.participations.length + 1);
  next.participations.push({ id, campaign: cid, programme: mp, status: 'pending', villages: plan.vils, ctype: plan.ctype, summary: plan.lines[0] });
  addLog(next, actor, `asked to add ${S.programmes[mp]} to ${cid}`);
  return { state: next, id, lines: plan.lines };
}

export function decideJoin(S, pid, ok, actor) {
  const p = S.participations.find(x => x.id === pid);
  if (!p) return { error: 'No such join.' };
  const c = S.campaigns.find(x => x.id === p.campaign);
  const next = structuredClone(S);
  if (ok) {
    next.participations.find(x => x.id === pid).status = 'accepted';
    addLog(next, actor, `accepted ${S.programmes[p.programme]} into ${c.id}`);
  } else {
    next.participations = next.participations.filter(x => x.id !== pid);
    addLog(next, actor, `declined ${S.programmes[p.programme]} for ${c.id}`);
  }
  return { state: next };
}

export function withdraw(S, cid, mp, actor) {
  const next = structuredClone(S);
  next.participations = next.participations.filter(p => !(p.campaign === cid && p.programme === mp));
  addLog(next, actor, `withdrew from ${cid}`);
  return { state: next };
}

// ---- Delivery plan ----

export function planFormulas({ total, days, pppd, ratio, tcov, dpp }) {
  const workers = days && pppd ? Math.ceil(total / (pppd * days)) : 0;
  const supervisors = workers && ratio ? Math.ceil(workers / ratio) : 0;
  const doses = Math.ceil(total * (tcov || 0) / 100 * (dpp || 0));
  return { workers, supervisors, doses };
}

// Target people come from the household register: every member of every household in the village.
export function registerPop(S, vils) {
  const pop = {};
  vils.forEach(v => { pop[v] = S.households.filter(h => h.village === v).reduce((a, h) => a + h.members.length, 0); });
  return pop;
}

export function validatePlan(S, f) {
  const vils = f.vils || [];
  const pop = registerPop(S, vils);
  const total = vils.reduce((a, v) => a + pop[v], 0);
  const errs = [];
  if (!vils.length) errs.push('Choose at least one village.');
  if (vils.some(v => !pop[v])) errs.push('Target people come from the household register. Enumerate households in every chosen village first.');
  if (!f.start || !f.end) errs.push('Choose campaign start and end dates.');
  else if (f.start > f.end) errs.push('Campaign end must be on or after its start.');
  if (!f.cut) errs.push('Choose an opt-in cut-off.');
  else if (f.start && f.cut > f.start) errs.push('The cut-off must be on or before the campaign start.');
  if (!f.ts || !f.te) errs.push('Choose training dates.');
  else if (f.ts > f.te) errs.push('Training end must be on or after training start.');
  else if (f.start && f.te > f.start) errs.push('Training must finish before the campaign starts.');
  if (!(f.pppd > 0)) errs.push('Enter how many people one worker reaches per day.');
  if (!(f.ratio > 0)) errs.push('Enter how many workers one supervisor oversees.');
  if (!(f.dpp > 0)) errs.push('Enter doses per person.');
  if (!(f.tcov > 0 && f.tcov <= 100)) errs.push('Target coverage must be between 1 and 100.');
  if (!(f.ages || []).length) errs.push('Choose at least one age group.');
  if (!(f.commodity || '').trim()) errs.push('Enter the commodity.');
  const days = f.start && f.end && f.start <= f.end ? dn(f.end) - dn(f.start) + 1 : 0;
  const { workers, supervisors, doses } = planFormulas({ total, days, pppd: f.pppd, ratio: f.ratio, tcov: f.tcov, dpp: f.dpp });
  const plan = { pop, total, days, strategy: f.strategy, ts: f.ts, te: f.te, pppd: f.pppd, ratio: f.ratio, workers, supervisors, commodity: (f.commodity || '').trim(), dpp: f.dpp, tcov: f.tcov, doses, ages: f.ages };
  return { errs, plan };
}

export function publishCampaign(S, f, actor) {
  const { errs, plan } = validatePlan(S, f);
  if (errs.length) return { error: errs[0], errs };
  const next = structuredClone(S);
  const id = nextId(next);
  next.campaigns.push({ id, programme: f.prog, ctype: f.type, createdBy: actor, villages: f.vils, start: f.start, end: f.end, cutoff: f.cut, plan });
  addLog(next, actor, `published ${S.programmes[f.prog]} ${id} with a plan for ${plan.workers} workers`);
  const warn = stockWarning(S, plan);
  return { state: next, id, warnings: warn ? [warn] : [] };
}

// ---- Visits: one visit records services for several diseases at once ----

export function recordVisit(S, { workerId, hhId, selections, actor }) {
  const w = S.workers.find(x => x.id === workerId);
  const h = S.households.find(x => x.id === hhId);
  if (!w || !h) return { error: 'Choose a worker and household.' };
  if (!selections.length) return { error: 'Tick at least one dose or registration.' };
  const progs = [...new Set(selections.map(s => s.p))];
  const untrained = progs.filter(p => !isTrained(S, w.id, p));
  if (untrained.length) return { error: `${w.name} is not trained for ${untrained.map(p => S.programmes[p]).join(' or ')} yet. Record the training first.` };
  const cmap = Object.fromEntries(liveServices(S, h, progs).map(s => [s.programme, s.campaign]));
  const next = structuredClone(S);
  const id = 'V' + (next.visits.length + 1);
  const doses = [];
  selections.forEach(s => {
    if (!cmap[s.p]) return;
    const mem = h.members[s.m];
    if (!mem) return;
    doses.push({ id: 'D' + (next.doses.length + doses.length + 1), visit: id, hh: h.id, member: mem.name, programme: s.p, worker: w.id, type: s.t === 'dose' ? 'dose' : 'info', date: next.today, campaign: cmap[s.p] });
  });
  if (!doses.length) return { error: 'None of the ticked services has a live campaign today.' };
  const need = {};
  doses.filter(d => d.type === 'dose').forEach(d => { const k = commodityOf(next, d.campaign); if (k) need[k] = (need[k] || 0) + 1; });
  for (const [k, n] of Object.entries(need)) {
    const st = next.stock.find(x => x.commodity === k);
    const have = st ? st.qty : 0;
    if (have < n) return { error: `Only ${have} ${k} left in stock; this visit needs ${n}.` };
    st.qty -= n;
  }
  next.doses.push(...doses);
  const dis = progs.filter(p => cmap[p]);
  next.visits.push({ id, hh: h.id, worker: w.id, date: next.today, programmes: dis });
  addLog(next, actor, `visit ${id} to ${h.id}: ${doses.length} service${doses.length === 1 ? '' : 's'} across ${dis.length} disease${dis.length === 1 ? '' : 's'}`);
  return { state: next, visit: id, services: doses.length, diseases: dis.length };
}

// ---- Coverage and payments ----

export function memberProgs(S, h, m) {
  return [...new Set(S.doses.filter(d => d.type === 'dose' && d.hh === h.id && d.member === m.name).map(d => d.programme))];
}
export function covOK(S, h, m, progs) {
  return memberProgs(S, h, m).some(p => progs.includes(p));
}

// Target against achieved for the programmes in view. Null when no plan exists.
export function coverageTarget(S, progs) {
  const camps = S.campaigns.filter(c => c.plan && progs.includes(c.programme));
  if (!camps.length) return null;
  const target = camps.reduce((a, c) => a + c.plan.total, 0);
  const vils = [...new Set(camps.flatMap(c => c.villages))];
  const hs = S.households.filter(h => vils.includes(h.village));
  const reached = hs.reduce((a, h) => a + h.members.filter(m => covOK(S, h, m, progs)).length, 0);
  const planned = camps.reduce((a, c) => a + c.plan.doses, 0);
  const used = S.doses.filter(d => d.type === 'dose' && progs.includes(d.programme) && camps.some(c => c.id === d.campaign)).length;
  return { target, reached, planned, used, campaigns: camps.length };
}

// Household reach across diseases: each household counts once, however many diseases reach it.
export function householdReach(S, scope) {
  const rows = S.households.map(h => ({
    h,
    diseases: scope.filter(p => h.members.some(m => covOK(S, h, m, [p]))),
    members: h.members.filter(m => covOK(S, h, m, scope)).length
  }));
  return {
    rows,
    none: rows.filter(r => !r.diseases.length).length,
    one: rows.filter(r => r.diseases.length === 1).length,
    many: rows.filter(r => r.diseases.length >= 2).length
  };
}

export function paymentRows(S, progs) {
  const rows = [];
  S.workers.forEach(w => trainedFor(S, w.id).filter(p => progs.includes(p)).forEach(p => {
    const doses = S.doses.filter(d => d.worker === w.id && d.programme === p && d.type === 'dose').length;
    const info = S.doses.filter(d => d.worker === w.id && d.programme === p && d.type === 'info').length;
    rows.push({ worker: w.name, programme: p, doses, info, amount: doses * RATES[p].dose + info * RATES[p].info });
  }));
  return rows;
}

// Things the central roles should look at.
export function attentionItems(S) {
  const noPlan = S.campaigns.filter(c => !c.plan);
  const pend = S.participations.filter(p => p.status === 'pending');
  const short = S.campaigns.filter(c => c.plan && (c.recruited || 0) < c.plan.workers);
  const ended = S.campaigns.filter(c => c.plan && !c.closed && S.today > c.end);
  const items = [];
  if (ended.length) items.push({ kind: 'close', n: ended.length, text: `${ended.length} campaign${ended.length === 1 ? '' : 's'} ended but not closed: ${ended.map(c => c.id).join(', ')}` });
  S.campaigns.filter(c => c.plan && !c.closed).forEach(c => {
    const w = stockWarning(S, c.plan);
    if (w) items.push({ kind: 'stock', n: 1, text: `${c.id}: ${w.replace(/^Warning: /, '')}` });
  });
  if (pend.length) items.push({ kind: 'pending', n: pend.length, text: `${pend.length} join${pend.length === 1 ? '' : 's'} waiting for a lead programme's decision` });
  if (noPlan.length) items.push({ kind: 'noplan', n: noPlan.length, text: `${noPlan.length} campaign${noPlan.length === 1 ? '' : 's'} with no delivery plan: ${noPlan.map(c => c.id).join(', ')}` });
  if (short.length) items.push({ kind: 'short', n: short.length, text: `${short.length} campaign${short.length === 1 ? '' : 's'} short of workers: ${short.map(c => `${c.id} (${c.plan.workers - (c.recruited || 0)} short)`).join(', ')}` });
  return items;
}

// ---- Close and reconcile ----

// Planned against delivered for one campaign. A campaign has one programme, so this is also the by-disease view.
export function reconcile(S, cid) {
  const c = S.campaigns.find(x => x.id === cid);
  if (!c || !c.plan) return null;
  const doses = S.doses.filter(d => d.campaign === cid && d.type === 'dose');
  const delivered = doses.length;
  const reached = new Set(doses.map(d => d.hh + '|' + d.member)).size;
  const byWorker = S.workers.map(w => ({ worker: w.name, doses: doses.filter(d => d.worker === w.id).length })).filter(r => r.doses);
  return {
    programme: S.programmes[c.programme], target: c.plan.total, reached,
    planned: c.plan.doses, delivered, variance: delivered - c.plan.doses,
    pct: c.plan.doses ? Math.round(delivered / c.plan.doses * 100) : 0,
    workersPlanned: c.plan.workers, workersRecruited: c.recruited || 0, byWorker
  };
}

export function closeCampaign(S, cid, actor) {
  const c = S.campaigns.find(x => x.id === cid);
  if (!c) return { error: 'No such campaign.' };
  if (!c.plan) return { error: `${cid} has no delivery plan to reconcile against.` };
  if (c.closed) return { error: `${cid} is already closed.` };
  if (S.today < c.end) return { error: `${cid} runs until ${c.end}. It can close on or after that date.` };
  const rec = reconcile(S, cid);
  const next = structuredClone(S);
  next.campaigns.find(x => x.id === cid).closed = { date: S.today, delivered: rec.delivered, planned: rec.planned };
  addLog(next, actor, `closed ${cid}: ${rec.delivered} of ${rec.planned} planned doses delivered`);
  return { state: next, reconciliation: rec };
}

// ---- Household review and recruitment ----

export function approveHousehold(S, id, actor) {
  const h = S.households.find(x => x.id === id);
  if (!h) return { error: 'No such household.' };
  const next = structuredClone(S);
  next.households.find(x => x.id === id).approved = true;
  addLog(next, actor, `approved ${id}`);
  return { state: next };
}

export function rejectHousehold(S, id, reason, actor) {
  const r = (reason || '').trim();
  if (!r) return { error: 'Give a reason for rejecting.' };
  if (!S.households.some(x => x.id === id)) return { error: 'No such household.' };
  const next = structuredClone(S);
  next.households = next.households.filter(x => x.id !== id);
  addLog(next, actor, `rejected ${id}: ${r}`);
  return { state: next };
}

export function setRecruited(S, cid, n, actor) {
  const c = S.campaigns.find(x => x.id === cid);
  if (!c) return { error: 'No such campaign.' };
  const next = structuredClone(S);
  next.campaigns.find(x => x.id === cid).recruited = Math.max(0, Number(n) || 0);
  addLog(next, actor, `set ${cid} recruited to ${Math.max(0, Number(n) || 0)}`);
  return { state: next };
}
