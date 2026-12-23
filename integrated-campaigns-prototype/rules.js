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
    tasks: [],
    requests: [],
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
    stock: [{ commodity: 'Drug', qty: 200 }, { commodity: 'Bednet', qty: 50 }],
    // Attribute registry: programmes add attributes to what workers collect. Records hold them by name.
    attributes: [{ name: 'Age', addedBy: 'cdu' }, { name: 'Sex', addedBy: 'cdu' }, { name: 'Bed net owned', addedBy: 'bednets' }],
    // Geography splits: where two lead programmes overlap in one village, the CDU records which one leads it.
    splits: [],
    campaigns: [
      { id: 'C1', programme: 'smc', ctype: 'Drug administration', createdBy: 'plan', villages: ['A', 'B'], start: '2027-01-05', end: '2027-01-20', cutoff: '2027-01-08', recruited: 1,
        plan: { pop: { A: 3, B: 2 }, total: 5, days: 16, strategy: 'Door to door', ts: '2026-12-01', te: '2027-01-04', pppd: 2, ratio: 5, workers: 1, supervisors: 1, commodity: 'Drug', dpp: 1, tcov: 100, doses: 5, ages: ['Under 5'] } },
      { id: 'C2', programme: 'polio', ctype: 'Vaccination', createdBy: 'prog', villages: ['A'], start: '2027-01-08', end: '2027-01-25', cutoff: '2027-01-15' },
      { id: 'C3', programme: 'bednets', ctype: 'Vector control', createdBy: 'camp', villages: ['B'], start: '2027-01-08', end: '2027-02-02', cutoff: '2027-01-20', recruited: 1,
        plan: { pop: { B: 2 }, total: 2, days: 26, strategy: 'Door to door', ts: '2026-12-01', te: '2027-01-04', pppd: 2, ratio: 5, workers: 1, supervisors: 1, commodity: 'Bednet', dpp: 1, tcov: 100, doses: 2, ages: ['All ages'] } },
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

// ---- Joins: a joining programme asks the CDU to add its service to the lead's campaign. No parallel campaign. ----

const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

// Assumptions behind the join impact. Stated on screen so the CDU can challenge them.
export const WORK_MINUTES = 420; // paid working minutes per worker per day
export const DEFAULT_COMMODITY = { smc: 'Drug', polio: 'Vaccine', bednets: 'Bednet' };

export function joinPlan(S, c, mp, { vils = [], ctype = '', attrs = [], newAttrs = [], dpp = 1, commodity, addMin = 0.5, trainDays = 5, tcov }) {
  const errs = [], lines = [];
  const prog = S.programmes[mp];
  const com = (commodity ?? DEFAULT_COMMODITY[mp] ?? '').toString().trim();
  const cov = Number(tcov ?? (c.plan ? c.plan.tcov : 90));
  if (c.programme === mp) errs.push('Your programme leads this campaign.');
  if (S.today > c.cutoff) errs.push(`The opt-in cut-off was ${c.cutoff}.`);
  if (!RATES[mp]) errs.push(`${prog || 'This programme'} has no payment rates yet, so its workers cannot be paid for this service.`);
  if (!(Number(dpp) > 0)) errs.push('Enter how many doses each person needs.');
  if (!(Number(addMin) >= 0)) errs.push('Extra minutes per person cannot be negative.');
  if (!(Number.isInteger(Number(trainDays)) && Number(trainDays) >= 0)) errs.push('Training days must be a whole number, zero or more.');
  if (!(cov > 0 && cov <= 100)) errs.push('Target coverage must be between 1 and 100.');
  if (!com) errs.push('Enter the commodity your service uses.');
  if (!vils.length) errs.push('Choose at least one village.');
  if (vils.some(v => !c.villages.includes(v))) errs.push('Villages must be among the lead campaign\'s villages.');
  const known = S.attributes || [];
  const unknown = attrs.filter(a => !known.some(k => k.name === a));
  if (unknown.length) errs.push(`Choose attributes from the registry: ${unknown.join(', ')}.`);
  const fresh = newAttrs.map(n => n.trim()).filter(Boolean);
  const dupes = fresh.filter(n => known.some(k => k.name.toLowerCase() === n.toLowerCase()));
  if (dupes.length) errs.push(`${dupes.join(', ')} already in the registry. Tick it in the list instead.`);
  if (new Set(fresh.map(n => n.toLowerCase())).size !== fresh.length) errs.push('Each new attribute is listed once.');
  const clash = S.campaigns.filter(x => x.programme === mp && x.id !== c.id && x.villages.some(v => vils.includes(v)) && x.start <= c.end && x.end >= c.start);
  const clashP = S.participations.filter(p => p.programme === mp && p.status !== 'declined' && p.campaign !== c.id && (p.villages || []).some(v => vils.includes(v)) && (() => {
    const k = S.campaigns.find(y => y.id === p.campaign);
    return !!k && k.start <= c.end && k.end >= c.start;
  })());
  const days = dn(c.cutoff) - dn(S.today);
  const vnames = vils.map(v => S.villages[v]).join(', ') || 'no villages yet';
  const allAttrs = [...new Set([...attrs, ...fresh])];
  lines.push(`${prog} adds its ${ctype || 'service'} to ${c.id} in ${vnames}, on the campaign's shared dates ${c.start} to ${c.end}.`);
  lines.push('No new campaign is created. Your services sit inside the lead campaign.');
  lines.push(allAttrs.length ? `${prog} collects: ${allAttrs.join(', ')}.` : `${prog} collects no extra attributes.`);
  if (fresh.length) lines.push(`${fresh.join(', ')} will be added to the registry under ${prog}, for other programmes to see.`);
  if (RATES[mp]) lines.push(`Paid at the ${prog} rates: ${RATES[mp].dose} per dose, ${RATES[mp].info} per information task.`);
  if (clash.length || clashP.length) lines.push(`Warning: ${prog} already runs ${[...clash.map(x => x.id), ...clashP.map(p => p.campaign)].join(', ')} in these villages on overlapping dates.`);
  lines.push('The Campaign Delivery Unit accepts or declines. Until then the join is pending.');
  lines.push(`Once accepted, your workers can record visits for ${prog} in these villages from ${c.start}.`);
  lines.push(`Opt-in closes ${c.cutoff}${days >= 0 ? ` (${days} day${days === 1 ? '' : 's'} left)` : ''}.`);
  return { errs, lines, vils, ctype, attrs: allAttrs, newAttrs: fresh, dpp: Number(dpp), commodity: com, addMin: Number(addMin), trainDays: Number(trainDays), tcov: cov };
}

export function requestJoin(S, cid, mp, form, actor) {
  const c = S.campaigns.find(x => x.id === cid);
  if (!c) return { error: 'No such campaign.' };
  const plan = joinPlan(S, c, mp, form);
  if (plan.errs.length) return { error: plan.errs[0], errs: plan.errs };
  const next = structuredClone(S);
  const id = 'P' + (next.participations.length + 1);
  next.participations.push({ id, campaign: cid, programme: mp, status: 'pending', to: 'cdu', villages: plan.vils, ctype: plan.ctype, attrs: plan.attrs, summary: plan.lines[0], dpp: plan.dpp, commodity: plan.commodity, addMin: plan.addMin, trainDays: plan.trainDays, tcov: plan.tcov });
  if (plan.newAttrs.length) next.attributes = [...(next.attributes || []), ...plan.newAttrs.map(name => ({ name, addedBy: mp }))];
  addLog(next, actor, `asked the CDU to add ${S.programmes[mp]} to ${cid}`);
  return { state: next, id, lines: plan.lines };
}

const overlaps = (a, b) => a.start <= b.end && a.end >= b.start;
const deliveredDoses = (S, cid) => S.doses.filter(d => d.campaign === cid && d.type === 'dose').length;

// Workers and doses already promised to other campaigns on overlapping dates: lead plans and accepted joins.
export function committedTo(S, c, prog, commodity, exceptJoin) {
  let workers = 0, doses = 0;
  for (const x of S.campaigns) {
    if (x.id === c.id || !x.plan || !overlaps(x, c)) continue;
    if (x.programme === prog) workers += x.plan.workers;
    if (x.plan.commodity === commodity) doses += Math.max(0, x.plan.doses - deliveredDoses(S, x.id));
  }
  for (const p of S.participations) {
    if (p.status !== 'accepted' || p.campaign === c.id || p.id === exceptJoin) continue;
    const x = S.campaigns.find(y => y.id === p.campaign);
    if (!x || !overlaps(x, c)) continue;
    if (p.programme === prog) workers += (p.committed || {}).workers || 0;
    if ((p.commodity || DEFAULT_COMMODITY[p.programme]) === commodity) doses += (p.committed || {}).doses || 0;
  }
  return { workers, doses };
}

// What accepting a join would do to the lead campaign: workers, supervisors, days, training, stock, payments, people.
// Blocks stop an accept; warnings are shown and must be acknowledged.
export function joinImpact(S, pid) {
  const p = S.participations.find(x => x.id === pid);
  if (!p) return { error: 'No such join.' };
  return joinImpactFor(S, p);
}

// The same impact for any join, including one that is only proposed.
export function joinImpactFor(S, p) {
  const c = S.campaigns.find(x => x.id === p.campaign);
  if (!c) return { error: 'No such campaign.' };
  const joiner = S.programmes[p.programme], lead = S.programmes[c.programme];
  const blocks = [], warns = [];
  const pid = p.id;
  const base = { pid, campaign: c.id, ctype: p.ctype || '', joiner, lead, villages: (p.villages || c.villages).map(v => S.villages[v]), start: c.start, end: c.end, cutoff: c.cutoff, blocks, warns };
  if (!c.plan) { blocks.push(`${c.id} has no delivery plan, so the join cannot be measured against it.`); return { ...base, canAccept: false }; }
  const plan = c.plan;
  const pv = p.villages || c.villages;
  // Target people: bednets reach everyone; SMC and polio reach children under 5.
  const people = pv.reduce((a, v) => a + S.households.filter(h => h.village === v).reduce((b, h) => b + h.members.filter(m => p.programme === 'bednets' || m.age < 5).length, 0), 0);
  const tcov = p.tcov ?? plan.tcov ?? 90, dpp = p.dpp ?? 1, addMin = p.addMin ?? 0.5, trainDays = p.trainDays ?? 5;
  const commodity = p.commodity || DEFAULT_COMMODITY[p.programme] || '';
  const days = plan.days, recruited = c.recruited || 0;
  // Minutes: the lead's own work at its pace, plus the joiner's people at the same pace plus its extra minutes per person.
  const leadMin = plan.total * WORK_MINUTES / plan.pppd;
  const extraMin = people * (WORK_MINUTES / plan.pppd + addMin);
  const needAfter = Math.ceil((leadMin + extraMin) / (WORK_MINUTES * days));
  const extraWorkers = Math.max(0, needAfter - plan.workers);
  const toRecruit = Math.max(0, needAfter - recruited);
  const supAfter = needAfter ? Math.ceil(needAfter / plan.ratio) : 0;
  const dayNow = recruited ? Math.ceil(leadMin / (WORK_MINUTES * recruited)) : null;
  const dayAfter = recruited ? Math.ceil((leadMin + extraMin) / (WORK_MINUTES * recruited)) : null;
  // Training: workers who will deliver the joined service need training for that programme ending before the campaign starts.
  const trained = S.workers.filter(w => S.training.some(t => t.worker === w.id && t.programme === p.programme && t.end <= c.start)).length;
  const cm = committedTo(S, c, p.programme, commodity, p.id);
  const available = Math.max(0, trained - cm.workers);
  const trainingGap = Math.max(0, needAfter - available);
  const daysToStart = dn(c.start) - dn(S.today);
  // Stock: the lead's undelivered doses and the joiner's doses come from the same stock when the commodity matches.
  const leadDoses = plan.commodity === commodity ? Math.max(0, plan.doses - deliveredDoses(S, c.id)) : 0;
  const doses = Math.ceil(people * tcov / 100 * dpp);
  const st = S.stock.find(x => x.commodity === commodity);
  const have = st ? st.qty : 0;
  const stockLeft = have - leadDoses - cm.doses - doses;
  const rate = RATES[p.programme] || { dose: 0, info: 0 };
  const pay = doses * rate.dose + people * rate.info;
  // Consequences and warnings.
  if (S.today > c.cutoff) blocks.push(`The opt-in cut-off was ${c.cutoff}. The CDU cannot accept new participants now.`);
  if (stockLeft < 0) blocks.push(`${commodity}: ${have} on hand, but ${leadDoses + doses} are needed. Short by ${-stockLeft}.`);
  if (!people) warns.push('No one in these villages is in the target group, so this service reaches nobody.');
  if (toRecruit > 0) warns.push(`Recruit ${toRecruit} more worker${toRecruit === 1 ? '' : 's'} before ${c.start}.`);
  if (trainingGap > 0) warns.push(`${trainingGap} worker${trainingGap === 1 ? ' has' : 's have'} no ${joiner} training ending before ${c.start}. Record training before the campaign starts.`);
  if (daysToStart >= 0 && trainDays > daysToStart) warns.push(`New training takes ${trainDays} days; only ${daysToStart} days remain before ${c.start}.`);
  if (dayAfter !== null && dayAfter > days) warns.push(`With ${recruited} recruited, the work takes ${dayAfter} days; the campaign has ${days}.`);
  if (supAfter > plan.supervisors) warns.push(`${supAfter - plan.supervisors} more supervisor${supAfter - plan.supervisors === 1 ? '' : 's'} needed.`);
  const clashP = S.participations.some(x => x.id !== pid && x.status !== 'declined' && x.programme === p.programme && x.campaign !== c.id && (x.villages || []).some(v => pv.includes(v)));
  if (clashP) warns.push(`${joiner} already has a request in these villages on another campaign.`);
  return {
    ...base, people, tcov, dpp, addMin, trainDays, commodity,
    plan: { workers: plan.workers, supervisors: plan.supervisors, days },
    recruited, needAfter, extraWorkers, toRecruit, supAfter, dayNow, dayAfter,
    trained, available, committedWorkers: cm.workers, trainingGap, daysToStart,
    leadDoses, otherDoses: cm.doses, doses, have, stockLeft, pay, canAccept: blocks.length === 0
  };
}

// Only the CDU accepts or declines. It cannot accept after the cut-off, or while stock is short, and must acknowledge the consequences.
export function decideJoin(S, pid, ok, actor, { acknowledged = false } = {}) {
  if (actor !== 'cdu') return { error: 'Only the Campaign Delivery Unit accepts or declines joins.' };
  const p = S.participations.find(x => x.id === pid);
  if (!p) return { error: 'No such join.' };
  const c = S.campaigns.find(x => x.id === p.campaign);
  if (ok && S.today > c.cutoff) return { error: `The opt-in cut-off was ${c.cutoff}. The CDU cannot accept new participants now.` };
  let im = null;
  if (ok) {
    im = joinImpact(S, pid);
    if (im.blocks && im.blocks.length) return { error: im.blocks[0], impact: im };
    if (!acknowledged) return { error: 'Read the consequences and tick that you accept them before accepting.', impact: im };
  }
  const next = structuredClone(S);
  if (ok) {
    const acc = next.participations.find(x => x.id === pid);
    acc.status = 'accepted';
    acc.committed = { workers: im.needAfter, doses: im.doses };
    addLog(next, actor, `accepted ${S.programmes[p.programme]} into ${c.id}`);
  } else {
    const dec = next.participations.find(x => x.id === pid);
    dec.status = 'declined';
    dec.declinedOn = S.today;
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

// ---- Geography splits: where two lead programmes overlap in one village, the CDU records which one leads it ----

export function recordSplit(S, { village, lead, between = [], agreedBy = [] }, actor) {
  if (actor !== 'cdu') return { error: 'Only the Campaign Delivery Unit records a geography split.' };
  if (!S.villages[village]) return { error: 'Choose a village.' };
  if (between.length !== 2 || between[0] === between[1]) return { error: 'A split is between two different programmes.' };
  if (!between.every(p => S.programmes[p])) return { error: 'Choose two programmes.' };
  if (!between.includes(lead)) return { error: 'The leading programme must be one of the two.' };
  if (!sameSet(agreedBy, between)) return { error: 'Both programmes must agree to the split before it is recorded.' };
  const splits = S.splits || [];
  if (splits.some(s => s.village === village && sameSet(s.between, between))) return { error: `A split for ${S.villages[village]} between these programmes is already recorded.` };
  const next = structuredClone(S);
  next.splits = [...splits, { id: 'S' + (splits.length + 1), village, lead, between: [...between], recordedBy: actor }];
  addLog(next, actor, `recorded a split in ${S.villages[village]}: ${S.programmes[lead]} leads`);
  return { state: next };
}

// A village is led by one programme at a time on overlapping dates. Another lead may take it only under a recorded split.
export function leadClash(S, prog, vils, start, end) {
  if (!start || !end) return null;
  for (const x of S.campaigns) {
    if (x.programme === prog || x.start > end || x.end < start) continue;
    for (const v of x.villages.filter(v => vils.includes(v))) {
      const split = (S.splits || []).some(s => s.village === v && s.lead === prog && s.between.includes(x.programme));
      if (!split) return `${S.villages[v]} is already in ${x.id}, led by ${S.programmes[x.programme]}, on overlapping dates. The CDU must record a geography split before you publish here.`;
    }
  }
  return null;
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
  const clash = leadClash(S, f.prog, f.vils, f.start, f.end);
  if (clash) return { error: clash, errs: [clash] };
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
  if (pend.length) items.push({ kind: 'pending', n: pend.length, text: `${pend.length} join${pend.length === 1 ? '' : 's'} waiting for the CDU's decision` });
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

// ---- Daily tasks: the CDU gives one team one village for one day of a campaign (doc T1 to T8, D2, D10) ----
// Progress is counted per campaign, day and village from recorded visits, so a reallocated task keeps the work already done.

// 'All ages' covers everyone. An unknown label matches nobody, so a typo cannot silently drop children or adults.
const ageMatches = (ages, age) => (ages || []).some(a => a === 'All ages' || (a === 'Under 5' ? age < 5 : a === '5 to 14' ? age >= 5 && age <= 14 : a === '15 and over' && age >= 15));
const villageOf = (S, hhId) => (S.households.find(h => h.id === hhId) || {}).village;

export function eligibleIn(S, c, vil) {
  return S.households.filter(h => h.village === vil).reduce((a, h) => a + h.members.filter(m => ageMatches(c.plan.ages, m.age)).length, 0);
}

// Visits recorded for this campaign, on this day, in this village, counting each person once.
export function taskProgress(S, t) {
  const seen = new Set();
  S.doses.forEach(d => {
    if (d.campaign === t.campaign && d.date === t.date && d.type === 'dose' && villageOf(S, d.hh) === t.village) seen.add(d.hh + '|' + d.member);
  });
  const done = seen.size;
  return { done, expected: t.expected, pct: t.expected ? Math.min(100, Math.round(done / t.expected * 100)) : 0 };
}

// The state a task is in today. Reallocated is stored; the rest follow from visits and dates.
// delivered: doses reached the expected count. missed: the day has passed without enough doses.
export function taskState(S, t) {
  if (t.status === 'reallocated') return 'reallocated';
  const pr = taskProgress(S, t);
  if (pr.pct >= 100) return 'delivered';
  if (S.today > t.date) return 'missed';
  if (S.today === t.date) return 'due';
  return 'planned';
}

// Doses still to deliver under planned tasks for a commodity: these are not free for a new task.
export function reservedDoses(S, commodity) {
  return (S.tasks || []).filter(t => t.status === 'planned').reduce((a, t) => {
    const c = S.campaigns.find(x => x.id === t.campaign);
    if (!c || !c.plan || c.plan.commodity !== commodity) return a;
    return a + Math.max(0, t.expected - taskProgress(S, t).done);
  }, 0);
}

export function createTask(S, { campaign, date, village, team = [], actor }) {
  const c = S.campaigns.find(x => x.id === campaign);
  if (!c || !c.plan) return { error: 'Choose a campaign that has a delivery plan.' };
  if (!date || date < c.start || date > c.end) return { error: `${campaign} runs ${c.start} to ${c.end}. Choose a day inside it.` };
  if (date < S.today) return { error: 'A task can only be set for today or a later day.' };
  if (!c.villages.includes(village)) return { error: `${campaign} does not cover ${S.villages[village] || 'that village'}.` };
  if ((S.tasks || []).some(t => t.status === 'planned' && t.campaign === campaign && t.date === date && t.village === village)) return { error: `${S.villages[village]} already has a task for ${campaign} on ${date}.` };
  if (!team.length) return { error: 'Choose at least one worker for the team.' };
  const expected = Math.ceil(eligibleIn(S, c, village) * (c.plan.tcov || 0) / 100 * (c.plan.dpp || 0));
  if (!expected) return { error: `No one in ${S.villages[village]} is in the ${(c.plan.ages || []).join(' or ')} group. There is nothing to deliver.` };
  for (const wid of team) {
    const w = S.workers.find(x => x.id === wid);
    if (!w) return { error: 'Choose workers from the worker list.' };
    if (!S.training.some(t => t.worker === wid && t.programme === c.programme && t.end <= date)) return { error: `${w.name} is not trained for ${S.programmes[c.programme]} by ${date}.` };
    if ((S.tasks || []).some(t => t.status === 'planned' && t.date === date && t.team.includes(wid))) return { error: `${w.name} already has a task on ${date}.` };
  }
  const com = c.plan.commodity;
  const st = S.stock.find(x => x.commodity === com);
  const free = (st ? st.qty : 0) - reservedDoses(S, com);
  if (expected > free) return { error: `${com}: ${Math.max(0, free)} free in stock for this task's ${expected} doses. Receive stock before setting the task.` };
  const next = structuredClone(S);
  next.tasks = next.tasks || [];
  const id = 'K' + (next.tasks.length + 1);
  next.tasks.push({ id, campaign, date, village, team: [...team], expected, status: 'planned' });
  addLog(next, actor, `set task ${id}: ${village} on ${date} for ${campaign}`);
  return { state: next, id };
}

// Moves a planned task to another team. The old task is kept as reallocated; the work already recorded stays counted.
export function reallocate(S, taskId, team, reason, actor) {
  const t = (S.tasks || []).find(x => x.id === taskId);
  if (!t) return { error: 'No such task.' };
  if (t.status !== 'planned') return { error: 'Only a planned task can be reallocated.' };
  if (!(reason || '').trim()) return { error: 'Give a reason for reallocating.' };
  const marked = structuredClone(S);
  const old = marked.tasks.find(x => x.id === taskId);
  old.status = 'reallocated'; old.reason = reason.trim();
  const made = createTask(marked, { campaign: t.campaign, date: t.date, village: t.village, team, actor });
  if (made.error) return made;
  made.state.tasks.find(x => x.id === taskId).replacedBy = made.id;
  addLog(made.state, actor, `reallocated ${taskId} to ${made.id}: ${reason.trim()}`);
  return { state: made.state, id: made.id };
}

// Households with people in the campaign's age group not yet reached by its programme, per village. Drives next-day mop-up.
export function mopUp(S, campaignId) {
  const c = S.campaigns.find(x => x.id === campaignId);
  if (!c || !c.plan) return null;
  return c.villages.map(v => {
    let households = 0, people = 0;
    S.households.filter(h => h.village === v).forEach(h => {
      const left = h.members.filter(m => ageMatches(c.plan.ages, m.age) && !covOK(S, h, m, [c.programme])).length;
      if (left) { households++; people += left; }
    });
    return { village: v, households, people };
  });
}

// ---- Requests: a programme states what it needs. The CDU pairs it with a campaign. The two negotiate until agreed. ----
// Stages: open with the CDU (to pair) -> open with the programme (review) -> open with the CDU (answer) ... -> agreed -> confirmed.

const logReq = (r, S, by, kind, text) => r.events.push({ seq: r.events.length + 1, at: S.today, by, kind, text });
const TERM_KEYS = ['villages', 'tcov', 'dpp', 'addMin', 'trainDays', 'commodity'];

export function requestService(S, { programme, need }, actor) {
  if (!S.programmes[programme] || !RATES[programme]) return { error: 'Choose a programme that has payment rates.' };
  const n = need || {};
  const errs = [];
  if (!n.ctype) errs.push('Choose the service you provide.');
  if (!(n.villages || []).length) errs.push('Choose at least one village.');
  if ((n.villages || []).some(v => !S.villages[v])) errs.push('Choose villages from the list.');
  if (!(n.ages || []).length) errs.push('Choose at least one age group.');
  if (!n.start || !n.end) errs.push('Give the window you need: a start and an end.');
  else if (n.start > n.end) errs.push('The window end must be on or after its start.');
  if (!(Number(n.tcov) > 0 && Number(n.tcov) <= 100)) errs.push('Target coverage must be between 1 and 100.');
  if (!(Number(n.dpp) > 0)) errs.push('Enter how many doses each person needs.');
  if (!((n.commodity || '').trim())) errs.push('Enter the commodity.');
  if (!(Number(n.addMin) >= 0)) errs.push('Extra minutes per person cannot be negative.');
  if (!(Number.isInteger(Number(n.trainDays)) && Number(n.trainDays) >= 0)) errs.push('Training days must be a whole number, zero or more.');
  if (errs.length) return { error: errs[0], errs };
  const next = structuredClone(S);
  const id = 'R' + ((next.requests || []).length + 1);
  const r = { id, programme, actor, need: { ...n, commodity: n.commodity.trim(), tcov: Number(n.tcov), dpp: Number(n.dpp), addMin: Number(n.addMin), trainDays: Number(n.trainDays) }, status: 'open', turn: 'cdu', terms: null, round: 0, events: [], joinId: null };
  next.requests = [...(next.requests || []), r];
  logReq(next.requests.at(-1), S, 'programme', 'requested', `${S.programmes[programme]} asks for ${n.ctype} in ${n.villages.map(v => S.villages[v]).join(', ')}, ${n.start} to ${n.end}.`);
  return { state: next, id };
}

const findReq = (S, id) => (S.requests || []).find(x => x.id === id);

// Terms for one campaign. Hard rules return an error; the impact is computed on the proposed join.
function checkTerms(S, r, t) {
  const c = S.campaigns.find(x => x.id === t.campaign);
  if (!c || !c.plan) return { error: 'Choose a campaign that has a delivery plan.' };
  if (c.programme === r.programme) return { error: 'A programme cannot join its own campaign.' };
  if (S.today > c.cutoff) return { error: `${c.id} opt-in closed on ${c.cutoff}.` };
  const vils = t.villages || [];
  if (!vils.length || vils.some(v => !c.villages.includes(v))) return { error: `Choose villages that ${c.id} covers.` };
  const terms = { campaign: c.id, villages: [...vils], tcov: Number(t.tcov), dpp: Number(t.dpp), addMin: Number(t.addMin), trainDays: Number(t.trainDays), commodity: String(t.commodity || '').trim() };
  if (!(terms.tcov > 0 && terms.tcov <= 100) || !(terms.dpp > 0) || !(terms.addMin >= 0) || !Number.isInteger(terms.trainDays) || terms.trainDays < 0 || !terms.commodity) return { error: 'The terms are incomplete or out of range.' };
  const im = joinImpactFor(S, { id: 'proposed', campaign: c.id, programme: r.programme, villages: vils, ctype: r.need.ctype, status: 'pending', ...terms });
  if (im.error) return { error: im.error };
  if (im.blocks.length) return { error: im.blocks[0] };
  return { terms, impact: im };
}

// Candidate campaigns for a request, ranked by fit. Excluded campaigns carry the reason.
export function suggestPairings(S, reqId) {
  const r = findReq(S, reqId);
  if (!r) return { error: 'No such request.' };
  const need = r.need, reqDays = dn(need.end) - dn(need.start) + 1;
  const ranked = [], excluded = [];
  for (const c of S.campaigns) {
    const oStart = need.start > c.start ? need.start : c.start, oEnd = need.end < c.end ? need.end : c.end;
    const vils = c.villages.filter(v => need.villages.includes(v));
    const why = !c.plan ? 'no delivery plan'
      : c.programme === r.programme ? 'led by the same programme'
      : S.today > c.cutoff ? `opt-in closed on ${c.cutoff}`
      : (S.requests || []).some(x => x.id !== r.id && x.programme === r.programme && x.status === 'open' && x.terms && x.terms.campaign === c.id) ? 'already in review with this programme'
      : !vils.length ? 'covers none of the requested villages'
      : oStart > oEnd ? 'dates do not overlap the requested window'
      : null;
    if (why) { excluded.push({ campaign: c.id, why }); continue; }
    const hyp = { id: 'hyp', campaign: c.id, programme: r.programme, villages: vils, ctype: need.ctype, status: 'pending', tcov: need.tcov, dpp: need.dpp, addMin: need.addMin, trainDays: need.trainDays, commodity: need.commodity };
    const im = joinImpactFor(S, hyp);
    if (im.error || im.blocks.length) { excluded.push({ campaign: c.id, why: im.error || im.blocks[0] }); continue; }
    const days = dn(oEnd) - dn(oStart) + 1;
    const coverage = vils.length / need.villages.length, timeFit = days / reqDays;
    const score = Math.round(60 * coverage + 30 * timeFit - 2 * im.extraWorkers - im.toRecruit - 2 * im.trainingGap);
    const reasons = [
      `covers ${vils.length} of ${need.villages.length} villages`,
      `${days} of ${reqDays} requested days overlap`,
      im.extraWorkers ? `+${im.extraWorkers} worker${im.extraWorkers === 1 ? '' : 's'} on the team` : 'no extra workers',
      im.trainingGap ? `${im.trainingGap} need ${r.programme} training` : null
    ].filter(Boolean);
    ranked.push({ campaign: c.id, score, villages: vils, start: oStart, end: oEnd, reasons, warns: im.warns, impact: { workers: im.needAfter, extra: im.extraWorkers, stockLeft: im.stockLeft, pay: im.pay } });
  }
  ranked.sort((a, b) => b.score - a.score || (a.campaign < b.campaign ? -1 : 1));
  return { ranked, excluded };
}

// The CDU proposes a campaign and terms. It is then the programme's turn.
export function proposePairing(S, reqId, terms, actor) {
  if (actor !== 'cdu') return { error: 'Only the CDU proposes a pairing.' };
  const r0 = findReq(S, reqId);
  if (!r0) return { error: 'No such request.' };
  if (r0.status !== 'open' || r0.turn !== 'cdu') return { error: "It is not the CDU's turn on this request." };
  const chk = checkTerms(S, r0, terms);
  if (chk.error) return { error: chk.error };
  const next = structuredClone(S);
  const r = findReq(next, reqId);
  r.terms = chk.terms; r.round += 1; r.turn = 'programme';
  logReq(r, S, 'cdu', 'proposed', terms.note ? `Round ${r.round}: ${terms.note}` : `Round ${r.round}: paired with ${chk.terms.campaign}.`);
  return { state: next };
}

// The programme agrees, counters with changes to the terms, or declines.
export function respondToPairing(S, reqId, { action, changes = {}, note = '' }, actor) {
  if (actor !== 'programme') return { error: 'Only the programme answers a proposal.' };
  const r0 = findReq(S, reqId);
  if (!r0) return { error: 'No such request.' };
  if (r0.status !== 'open' || r0.turn !== 'programme') return { error: "It is not the programme's turn on this request." };
  const next = structuredClone(S);
  const r = findReq(next, reqId);
  if (action === 'decline') { r.status = 'declined'; r.turn = null; logReq(r, S, 'programme', 'declined', note || 'Declined.'); return { state: next }; }
  if (action === 'agree') { r.status = 'agreed'; r.turn = 'cdu'; logReq(r, S, 'programme', 'agreed', note || 'Agreed to these terms.'); return { state: next }; }
  if (action === 'counter') {
    const merged = { ...r0.terms, ...Object.fromEntries(Object.entries(changes).filter(([k]) => TERM_KEYS.includes(k))) };
    const chk = checkTerms(S, r0, merged);
    if (chk.error) return { error: chk.error };
    r.terms = chk.terms; r.turn = 'cdu';
    const what = Object.keys(changes).filter(k => TERM_KEYS.includes(k)).map(k => `${k} ${JSON.stringify(changes[k])}`).join(', ');
    logReq(r, S, 'programme', 'countered', `${what || 'No term change'}${note ? '. ' + note : ''}`);
    return { state: next };
  }
  return { error: 'Choose agree, counter or decline.' };
}

// The CDU asks the programme to adjust without changing the terms itself.
export function askAdjustment(S, reqId, note, actor) {
  if (actor !== 'cdu') return { error: 'Only the CDU asks for an adjustment.' };
  const r0 = findReq(S, reqId);
  if (!r0) return { error: 'No such request.' };
  if (r0.status !== 'open' || r0.turn !== 'cdu') return { error: "It is not the CDU's turn on this request." };
  if (!(note || '').trim()) return { error: 'Say what needs adjusting.' };
  const next = structuredClone(S);
  const r = findReq(next, reqId);
  r.turn = 'programme';
  logReq(r, S, 'cdu', 'asked', note.trim());
  return { state: next };
}

// The CDU confirms an agreed request. It becomes a join, and the same cut-off, stock and acknowledgement checks apply.
export function confirmRequest(S, reqId, { acknowledged = false } = {}, actor) {
  if (actor !== 'cdu') return { error: 'Only the CDU confirms an agreement.' };
  const r0 = findReq(S, reqId);
  if (!r0) return { error: 'No such request.' };
  if (r0.status !== 'agreed') return { error: 'Only an agreed request can be confirmed.' };
  const next = structuredClone(S);
  const pid = 'P' + (next.participations.length + 1);
  const t = r0.terms;
  next.participations.push({ id: pid, campaign: t.campaign, programme: r0.programme, status: 'pending', to: 'cdu', villages: t.villages, ctype: r0.need.ctype, attrs: [], summary: `From request ${reqId}`, dpp: t.dpp, commodity: t.commodity, addMin: t.addMin, trainDays: t.trainDays, tcov: t.tcov, requestId: reqId });
  const dec = decideJoin(next, pid, true, 'cdu', { acknowledged });
  if (dec.error) return { error: dec.error, impact: dec.impact };
  const done = dec.state;
  const r = findReq(done, reqId);
  r.status = 'confirmed'; r.turn = null; r.joinId = pid;
  logReq(r, S, 'cdu', 'confirmed', `Added to ${t.campaign} in ${t.villages.map(v => S.villages[v]).join(', ')}.`);
  return { state: done, joinId: pid };
}

export function withdrawRequest(S, reqId, actor) {
  const r0 = findReq(S, reqId);
  if (!r0) return { error: 'No such request.' };
  if (actor !== 'programme') return { error: 'Only the requesting programme withdraws.' };
  if (r0.status !== 'open' && r0.status !== 'agreed') return { error: 'This request is already closed.' };
  const next = structuredClone(S);
  const r = findReq(next, reqId);
  r.status = 'withdrawn'; r.turn = null;
  logReq(r, S, 'programme', 'withdrawn', 'Withdrawn by the programme.');
  return { state: next };
}

// Where a request stands, for the stage bar and the "your move" line.
export const REQ_STAGES = ['Requested', 'Paired', 'Review', 'Agreed', 'In campaign'];
export function requestStage(r) {
  if (r.status === 'declined') return { idx: -1, label: 'Declined', turn: null };
  if (r.status === 'withdrawn') return { idx: -1, label: 'Withdrawn', turn: null };
  if (r.status === 'confirmed') return { idx: 4, label: 'In campaign', turn: null };
  if (r.status === 'agreed') return { idx: 3, label: 'Agreed; the CDU confirms', turn: 'cdu' };
  if (!r.terms) return { idx: 0, label: 'Waiting for the CDU to pair this request', turn: 'cdu' };
  return { idx: r.turn === 'programme' ? 2 : 1, label: r.turn === 'programme' ? 'With the programme for review' : 'With the CDU to answer', turn: r.turn, round: r.round };
}

