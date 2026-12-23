import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  seed, liveServices, statusOf, unitUnder, requestJoin, decideJoin, withdraw,
  validatePlan, planFormulas, checkHousehold, saveHousehold, recordVisit,
  householdReach, coverageTarget, paymentRows, attentionItems, publishCampaign,
  recordTraining, isTrained, trainedFor, receiveStock, reconcile, closeCampaign, registerPop, stockWarning
} from './rules.js';

const H = (S, id) => S.households.find(h => h.id === id);

test('liveServices: own live campaigns only, by village', () => {
  const S = seed();
  // H3 is in Village B. SMC (C1 covers A and B) and Bednets (C3, Village B) are live on 10 Jan. Polio (C2) is Village A only.
  const got = liveServices(S, H(S, 'H3'), ['smc', 'bednets', 'polio']).map(s => s.programme);
  assert.deepEqual(got, ['smc', 'bednets']);
});

test('liveServices: an accepted join counts, a pending join does not', () => {
  const S = seed();
  S.today = '2027-02-05'; // C4 (SMC lead, Village B, 1-14 Feb) is live; C3 has ended
  S.participations.push({ id: 'P2', campaign: 'C4', programme: 'polio', status: 'accepted', villages: ['B'], ctype: 'Vaccination' });
  assert.deepEqual(liveServices(S, H(S, 'H3'), ['polio']).map(s => s.campaign), ['C4']);
  S.participations[1].status = 'pending';
  assert.deepEqual(liveServices(S, H(S, 'H3'), ['polio']), []);
});

test('statusOf: pending join and closed cut-off', () => {
  const S = seed();
  assert.equal(statusOf(S, S.campaigns[0], 'bednets', true).label, 'Join pending');
  assert.equal(statusOf(S, S.campaigns[0], 'polio', true).label, 'Closed to joining'); // cut-off 8 Jan has passed
});

test('unitUnder: villages sit inside their wards and the district', () => {
  const S = seed();
  assert.equal(unitUnder(S, 'A', 'W1'), true);
  assert.equal(unitUnder(S, 'A', 'W2'), false);
  assert.equal(unitUnder(S, 'A', 'D'), true);
  assert.equal(unitUnder(S, 'A', null), true);
});

test('recordVisit: one visit records several diseases at once and keeps the state immutable', () => {
  const S = seed();
  const before = S.doses.length;
  const r = recordVisit(S, {
    workerId: 'W2', hhId: 'H3', actor: 'deliv',
    selections: [{ m: 0, p: 'smc', t: 'dose' }, { m: 0, p: 'bednets', t: 'info' }, { m: 1, p: 'smc', t: 'dose' }]
  });
  assert.equal(r.error, undefined);
  assert.equal(r.services, 3);
  assert.equal(r.diseases, 2);
  assert.equal(r.state.doses.length, before + 3);
  assert.equal(r.state.visits.length, 1);
  const bednetRecord = r.state.doses.find(d => d.programme === 'bednets');
  assert.equal(bednetRecord.campaign, 'C3');
  assert.equal(bednetRecord.visit, r.visit);
  assert.equal(bednetRecord.type, 'info');
  assert.equal(S.doses.length, before, 'original state is not changed');
});

test('recordVisit: refuses when no ticked service is live', () => {
  const S = seed();
  // Grace is trained for polio, but no polio campaign covers Village B on 10 Jan.
  const r = recordVisit(S, { workerId: 'W1', hhId: 'H3', actor: 'deliv', selections: [{ m: 0, p: 'polio', t: 'dose' }] });
  assert.match(r.error, /None of the ticked services/);
  assert.equal(recordVisit(S, { workerId: 'W2', hhId: 'H3', actor: 'deliv', selections: [] }).error.length > 0, true);
});

test('requestJoin: adds a pending service to the lead campaign without creating a campaign', () => {
  const S = seed();
  const r = requestJoin(S, 'C4', 'bednets', { vils: ['B'], ctype: 'Vector control' }, 'deliv');
  assert.equal(r.error, undefined);
  assert.equal(r.state.campaigns.length, S.campaigns.length, 'no parallel campaign');
  const p = r.state.participations.find(x => x.campaign === 'C4' && x.programme === 'bednets');
  assert.equal(p.status, 'pending');
  assert.deepEqual(p.villages, ['B']);
});

test('requestJoin: refuses leading programme, past cut-off and no villages', () => {
  const S = seed();
  assert.match(requestJoin(S, 'C1', 'smc', { vils: ['A'] }, 'plan').error, /leads/);
  assert.match(requestJoin(S, 'C1', 'polio', { vils: ['A'] }, 'prog').error, /cut-off/);
  assert.match(requestJoin(S, 'C4', 'bednets', { vils: [] }, 'deliv').error, /village/);
});

test('requestJoin: warns when the joiner already runs a campaign in those villages on overlapping dates', () => {
  const S = seed();
  S.today = '2027-01-06'; // C1 cut-off (8 Jan) still open
  const r = requestJoin(S, 'C1', 'polio', { vils: ['A'], ctype: 'Vaccination' }, 'prog');
  assert.equal(r.error, undefined);
  assert.ok(r.lines.some(l => /^Warning: Polio already runs C2/.test(l)), r.lines.join(' | '));
  assert.equal(r.state.participations.find(p => p.id === r.id).status, 'pending');
});

test('decideJoin: accept keeps the join, decline removes it', () => {
  const S = seed();
  const acc = decideJoin(S, 'P1', true, 'plan').state;
  assert.equal(acc.participations.find(p => p.id === 'P1').status, 'accepted');
  const dec = decideJoin(S, 'P1', false, 'plan').state;
  assert.equal(dec.participations.length, 0);
  assert.equal(S.participations.length, 1, 'original state is not changed');
});

test('withdraw: removes the programme\'s own join', () => {
  const S = seed();
  const next = withdraw(S, 'C1', 'bednets', 'deliv').state;
  assert.equal(next.participations.length, 0);
});

test('planFormulas: workers, supervisors and doses', () => {
  assert.deepEqual(planFormulas({ total: 1000, days: 5, pppd: 60, ratio: 10, tcov: 100, dpp: 2 }), { workers: 4, supervisors: 1, doses: 2000 });
});

// Village A has 3 people on the register (H1: 2, H2: 1).
const planBase = { vils: ['A'], start: '2027-03-01', end: '2027-03-10', cut: '2027-02-20', ts: '2027-02-22', te: '2027-02-25', pppd: 60, ratio: 10, dpp: 1, tcov: 100, ages: ['Under 5'], commodity: 'Drug', strategy: 'cdd' };

test('validatePlan: target people are counted from the household register', () => {
  const S = seed();
  assert.deepEqual(registerPop(S, ['A', 'B']), { A: 3, B: 2 });
  const { errs, plan } = validatePlan(S, planBase);
  assert.deepEqual(errs, []);
  assert.equal(plan.total, 3);
  assert.equal(plan.days, 10);
  assert.equal(plan.workers, 1);
  assert.equal(plan.supervisors, 1);
  assert.equal(plan.doses, 3);
});

test('validatePlan: refuses a village with no enumerated households', () => {
  const S = seed();
  S.households = S.households.filter(h => h.village !== 'A');
  assert.ok(validatePlan(S, planBase).errs.some(e => /household register/.test(e)));
});

test('validatePlan: cut-off after start and training overlapping are refused', () => {
  const S = seed();
  assert.ok(validatePlan(S, { ...planBase, cut: '2027-03-05' }).errs.some(e => /cut-off/.test(e)));
  assert.ok(validatePlan(S, { ...planBase, te: '2027-03-02' }).errs.some(e => /Training must finish/.test(e)));
});

test('publishCampaign: adds the next campaign with its plan and warns when stock is short', () => {
  const S = seed();
  const f = { ...planBase, prog: 'polio', type: 'Vaccination' };
  const r = publishCampaign(S, f, 'prog');
  assert.equal(r.id, 'C15');
  assert.equal(r.state.campaigns.at(-1).plan.workers, 1);
  assert.deepEqual(r.warnings, []);
  S.stock = [{ commodity: 'Drug', qty: 1 }];
  assert.match(publishCampaign(S, f, 'prog').warnings[0], /1 Drug on hand/);
});

test('checkHousehold: same head name flagged, and a house within 30 m flagged', () => {
  const S = seed();
  assert.deepEqual(checkHousehold(S, { village: 'A', head: 'Mary Banda', lat: 0, lng: 0 }).matchId, 'H1');
  const near = checkHousehold(S, { village: 'A', head: 'Someone Else', lat: -12.97002, lng: 28.63001 });
  assert.equal(near.warns.length, 1);
  assert.equal(near.matchId, 'H1');
});

test('saveHousehold: refuses missing fields, asks before saving a flagged household, saves with override', () => {
  const S = seed();
  assert.ok(saveHousehold(S, { village: 'A', head: '', members: [], lat: 1, lng: 1 }, { actor: 'enum' }).error);
  const flagged = { village: 'A', head: 'Mary Banda', members: [{ name: 'Mary Banda', age: 34 }], lat: -12.97, lng: 28.63 };
  assert.ok(saveHousehold(S, flagged, { actor: 'enum' }).error);
  const ok = saveHousehold(S, flagged, { override: true, actor: 'enum' });
  assert.equal(ok.state.households.length, S.households.length + 1);
  assert.match(ok.state.households.at(-1).flag, /duplicate/);
});

test('householdReach: each household counts once across diseases', () => {
  const S = seed();
  const scope = ['smc', 'polio', 'bednets'];
  let r = householdReach(S, scope);
  assert.deepEqual(r.rows.find(x => x.h.id === 'H1').diseases, ['smc']);
  assert.equal(r.none, 10);
  assert.equal(r.one, 1);
  assert.equal(r.many, 0);
  S.doses.push({ id: 'Dx', hh: 'H1', member: 'Mary Banda', programme: 'bednets', worker: 'W2', type: 'dose', date: '2027-01-09', campaign: 'C3' });
  r = householdReach(S, scope);
  assert.deepEqual(r.rows.find(x => x.h.id === 'H1').diseases, ['smc', 'bednets']);
  assert.equal(r.many, 1);
});

test('coverageTarget: null without a plan; compares reach with target once a plan exists', () => {
  const S = seed();
  assert.equal(coverageTarget(S, ['smc']), null);
  S.campaigns[0].plan = { total: 100, doses: 80 };
  const t = coverageTarget(S, ['smc']);
  assert.equal(t.target, 100);
  assert.equal(t.planned, 80);
  assert.equal(t.reached, 1); // Tom Banda in H1 has an SMC dose; H1, H2, H3 are in Villages A and B
  assert.equal(t.used, 1);
});

test('paymentRows: pays doses and registrations at the programme rate', () => {
  const rows = paymentRows(seed(), ['smc', 'polio', 'bednets']);
  const w1smc = rows.find(r => r.worker.startsWith('Grace') && r.programme === 'smc');
  assert.equal(w1smc.doses, 1);
  assert.equal(w1smc.amount, 2);
});

test('attentionItems: pending joins and campaigns without plans', () => {
  const kinds = attentionItems(seed()).map(i => i.kind);
  assert.ok(kinds.includes('pending'));
  assert.ok(kinds.includes('noplan'));
  assert.ok(!kinds.includes('short'));
});

test('training: a worker is cleared for a programme only after its training has ended', () => {
  const S = seed();
  // Joseph's polio training runs 11 to 14 Jan; today is 10 Jan.
  assert.equal(isTrained(S, 'W2', 'polio'), false);
  assert.deepEqual(trainedFor(S, 'W2'), ['bednets', 'smc']);
  S.today = '2027-01-15';
  assert.equal(isTrained(S, 'W2', 'polio'), true);
});

test('training: a visit for an untrained programme is refused until training is recorded', () => {
  const S = seed();
  S.today = '2027-01-12'; // C7 is not in Village A; C2 (polio, Village A) is live from 8 Jan
  const refused = recordVisit(S, { workerId: 'W2', hhId: 'H1', actor: 'deliv', selections: [{ m: 0, p: 'polio', t: 'dose' }] });
  assert.match(refused.error, /not trained for Polio/);
  const ok = recordTraining(S, { workerId: 'W2', programme: 'polio', start: '2027-01-02', end: '2027-01-04', actor: 'focal' });
  assert.equal(ok.error, undefined);
  assert.equal(recordVisit(ok.state, { workerId: 'W2', hhId: 'H1', actor: 'deliv', selections: [{ m: 0, p: 'polio', t: 'dose' }] }).error, undefined);
});

test('training: refuses an end date before the start', () => {
  assert.match(recordTraining(seed(), { workerId: 'W1', programme: 'bednets', start: '2027-01-05', end: '2027-01-01', actor: 'focal' }).error, /end must be on or after/);
});

test('stock: a dose is issued from stock and refused when stock runs short', () => {
  const S = seed();
  S.campaigns[0].plan = { commodity: 'Drug', total: 3, doses: 3, workers: 1 };
  S.stock = [{ commodity: 'Drug', qty: 1 }];
  const sel = [{ m: 0, p: 'smc', t: 'dose' }, { m: 1, p: 'smc', t: 'dose' }]; // H3: Ruth and Ann, Village B, C1 live
  assert.match(recordVisit(S, { workerId: 'W2', hhId: 'H3', actor: 'deliv', selections: sel }).error, /Only 1 Drug left/);
  S.stock = [{ commodity: 'Drug', qty: 5 }];
  const r = recordVisit(S, { workerId: 'W2', hhId: 'H3', actor: 'deliv', selections: sel });
  assert.equal(r.error, undefined);
  assert.equal(r.state.stock[0].qty, 3);
  assert.equal(S.stock[0].qty, 5, 'original state is not changed');
});

test('stock: receiving adds to what is on hand', () => {
  const S = receiveStock(seed(), 'Drug', 50, 'focal').state;
  assert.equal(S.stock[0].qty, 250);
  assert.match(receiveStock(seed(), 'Drug', 0, 'focal').error, /above zero/);
  assert.match(stockWarning(seed(), { commodity: 'Drug', doses: 300 }), /200 Drug on hand/);
  assert.equal(stockWarning(seed(), { commodity: 'Drug', doses: 100 }), null);
});

test('close: refused before the campaign ends and refused without a plan', () => {
  const S = seed();
  S.campaigns[0].plan = { commodity: 'Drug', total: 3, doses: 3, workers: 1 };
  assert.match(closeCampaign(S, 'C1', 'plan').error, /runs until/);
  assert.match(closeCampaign(S, 'C2', 'prog').error, /no delivery plan/);
});

test('close: reconciles planned against delivered, then stops further doses', () => {
  const S = seed();
  S.campaigns[0].plan = { commodity: 'Drug', total: 3, doses: 3, workers: 1 };
  S.doses.push({ id: 'Dy', hh: 'H3', member: 'Ruth Zulu', programme: 'smc', worker: 'W2', type: 'dose', date: '2027-01-12', campaign: 'C1' });
  S.today = '2027-01-21';
  const r = closeCampaign(S, 'C1', 'plan');
  assert.equal(r.error, undefined);
  assert.equal(r.reconciliation.planned, 3);
  assert.equal(r.reconciliation.delivered, 2);
  assert.equal(r.reconciliation.pct, 67);
  assert.equal(r.state.campaigns[0].closed.delivered, 2);
  assert.match(closeCampaign(r.state, 'C1', 'plan').error, /already closed/);
  const later = recordVisit(r.state, { workerId: 'W2', hhId: 'H3', actor: 'deliv', selections: [{ m: 0, p: 'smc', t: 'dose' }] });
  assert.match(later.error, /None of the ticked services/);
});

test('attentionItems: an ended campaign with a plan that is not closed is flagged', () => {
  const S = seed();
  S.campaigns[0].plan = { commodity: 'Drug', total: 3, doses: 3, workers: 1 };
  S.today = '2027-01-21';
  assert.ok(attentionItems(S).some(i => i.kind === 'close'));
});
