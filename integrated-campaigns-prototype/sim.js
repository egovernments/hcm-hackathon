// Simulated states for every request stage, participation status, task status and actor view.
// Every record is produced by the rule functions in rules.js, so the data is one the rules could really produce.
import * as R from './rules.js';

const must = (res, what) => {
  if (res.error) throw new Error(`simulate: ${what}: ${res.error}`);
  return res.state;
};

export function simulated() {
  let S = R.seed();

  // Workers and training: one trained, one in training, one with a lapsed programme, one untrained.
  S.workers.push(
    { id: 'W3', name: 'Esther (polio cadre)' },
    { id: 'W4', name: 'Mwila (bednet cadre)' },
    { id: 'W5', name: 'Chanda (SMC cadre, in training)' },
    { id: 'W6', name: 'Brenda (new hire, untrained)' }
  );
  S.training.push(
    { id: 'T6', worker: 'W3', programme: 'polio', start: '2026-12-01', end: '2027-01-04' },
    { id: 'T7', worker: 'W4', programme: 'bednets', start: '2026-12-01', end: '2027-01-04' },
    { id: 'T8', worker: 'W5', programme: 'smc', start: '2027-01-10', end: '2027-01-20' }
  );

  // Stock: vaccines are on hand, drugs and nets are lower.
  S.stock.push({ commodity: 'Vaccine', qty: 300 });
  S.stock = S.stock.map(s => s.commodity === 'Bednet' ? { ...s, qty: 40 } : s);

  // Give two open campaigns a delivery plan so they can be paired.
  const planFor = (commodity, dpp, pop, total, doses) => ({
    pop, total, days: 14, strategy: 'Door to door', ts: '2026-12-01', te: '2027-01-04', pppd: 2, ratio: 5,
    workers: 2, supervisors: 1, commodity, dpp, tcov: 90, doses, ages: ['Under 5']
  });
  S.campaigns = S.campaigns.map(c => {
    if (c.id === 'C5') return { ...c, recruited: 2, plan: planFor('Vaccine', 1, { A: 3, B: 2 }, 5, 200) };
    if (c.id === 'C9') return { ...c, recruited: 1, plan: planFor('Bednet', 1, { Ch: 2 }, 2, 30) };
    return c;
  });

  // Requests, one per state. Each runs the real flow up to the state it shows.
  const need = (over) => ({ ctype: 'Vaccination', villages: ['A'], ages: ['Under 5'], start: '2027-02-10', end: '2027-02-24', tcov: 90, dpp: 1, commodity: 'Vaccine', addMin: 0.5, trainDays: 5, ...over });
  const pairWith = (state, rid, cid, terms) => {
    const sg = R.suggestPairings(state, rid);
    return { state, sg, cid, terms };
  };
  const propose = (state, rid, cid, villages, commodity) => must(
    R.proposePairing(state, rid, { campaign: cid, villages, tcov: 90, dpp: 1, addMin: 0.5, trainDays: 5, commodity }, 'cdu'), `propose ${rid}`);
  const reply = (state, rid, action, changes = {}, note = '') => must(
    R.respondToPairing(state, rid, { action, changes, note }, 'programme'), `${action} ${rid}`);
  const askAdj = (state, rid, note) => must(R.askAdjustment(state, rid, note, 'cdu'), `ask ${rid}`);
  const request = (state, programme, n) => must(R.requestService(state, { programme, need: n }, 'programme'), `request ${programme}`);

  // R1 requested: waiting for the CDU to pair.
  S = request(S, 'smc', need({ villages: ['A'], ctype: 'Drug administration', commodity: 'Drug', start: '2027-02-10', end: '2027-02-24' }));

  // R2 paired: the CDU has proposed C9 to bednets; with the programme for review.
  S = request(S, 'smc', need({ villages: ['Ch'], ctype: 'Vector control', commodity: 'Bednet', start: '2027-02-05', end: '2027-02-20' }));
  S = propose(S, 'R2', 'C9', ['Ch'], 'Bednet');

  // R3 countered: the programme countered C5 with lower coverage; the CDU to answer.
  S = request(S, 'smc', need({ villages: ['A', 'B'], start: '2027-02-10', end: '2027-02-24' }));
  S = propose(S, 'R3', 'C5', ['A', 'B'], 'Vaccine');
  S = reply(S, 'R3', 'counter', { tcov: 80 }, 'Coverage of 80% is enough here.');

  // R4 adjustment asked: the CDU asked for an adjustment; the programme to answer.
  S = request(S, 'smc', need({ villages: ['B'], ctype: 'Drug administration', commodity: 'Drug', start: '2027-02-10', end: '2027-02-24' }));
  S = propose(S, 'R4', 'C5', ['B'], 'Drug');
  S = reply(S, 'R4', 'counter', { tcov: 70 }, 'Could we start with a smaller coverage?');
  S = askAdj(S, 'R4', 'Please reduce the village list to the ones the campaign covers.');

  // R5 agreed: the programme agreed; the CDU to confirm.
  S = request(S, 'smc', need({ villages: ['Ch'], ctype: 'Vector control', commodity: 'Bednet', start: '2027-02-05', end: '2027-02-20' }));
  S = propose(S, 'R5', 'C9', ['Ch'], 'Bednet');
  S = reply(S, 'R5', 'agree', {}, 'Agreed to these terms.');

  // R6 confirmed: agreed and confirmed; now a participation in C3.
  S = request(S, 'smc', need({ villages: ['B'], ctype: 'Drug administration', commodity: 'Drug', start: '2027-01-12', end: '2027-01-30' }));
  S = propose(S, 'R6', 'C3', ['B'], 'Drug');
  S = reply(S, 'R6', 'agree', {}, 'Agreed.');
  S = must(R.confirmRequest(S, 'R6', { acknowledged: true }, 'cdu'), 'confirm R6');

  // R7 declined: the programme declined the CDU's proposal.
  S = request(S, 'smc', need({ villages: ['A'], ctype: 'Drug administration', commodity: 'Drug', start: '2027-02-10', end: '2027-02-24' }));
  S = propose(S, 'R7', 'C5', ['A'], 'Drug');
  S = reply(S, 'R7', 'decline', {}, 'Our team is not free in February.');

  // R8 withdrawn: the programme withdrew before pairing.
  S = request(S, 'bednets', need({ villages: ['A'], ctype: 'Vector control', commodity: 'Bednet', start: '2027-02-10', end: '2027-02-24' }));
  S = must(R.withdrawRequest(S, 'R8', 'programme'), 'withdraw R8');

  // R9 re-proposed: the programme countered, the CDU accepted the counter as its next proposal (round 2); with the programme.
  S = request(S, 'smc', need({ villages: ['Ch'], ctype: 'Vector control', commodity: 'Bednet', start: '2027-02-05', end: '2027-02-20' }));
  S = propose(S, 'R9', 'C9', ['Ch'], 'Bednet');
  S = reply(S, 'R9', 'counter', { trainDays: 3 }, 'Three training days is enough for our team.');
  const r9 = S.requests.find(x => x.id === 'R9');
  S = must(R.proposePairing(S, 'R9', { ...r9.terms, note: 'Agreed to three training days.' }, 'cdu'), 'accept counter R9');

  // R10 agreed, stock short: agreed on enough stock, then the vaccine stock was drawn down by other use.
  // The CDU's confirm is blocked until stock is received again.
  S = request(S, 'smc', need({ villages: ['A'], ctype: 'Vaccination', commodity: 'Vaccine', start: '2027-02-10', end: '2027-02-24' }));
  S = propose(S, 'R10', 'C5', ['A'], 'Vaccine');
  S = reply(S, 'R10', 'agree', {}, 'Agreed to these terms.');
  S.stock = S.stock.map(x => x.commodity === 'Vaccine' ? { ...x, qty: 120 } : x);

  // Participations: P1 is the seeded pending join. A second join is asked for and then declined by the CDU,
  // so the declined record shows on screen.
  const ask = R.requestJoin(S, 'C7', 'bednets', { vils: ['K'], ctype: 'Vector control', attrs: [], newAttrs: [], dpp: 1, commodity: 'Bednet', addMin: 0.5, trainDays: 5, tcov: 90 }, 'bednets');
  if (!ask.error) {
    S = ask.state;
    const pid = S.participations[S.participations.length - 1].id;
    const d = R.decideJoin(S, pid, false, 'cdu');
    if (!d.error) S = d.state;
  }

  // Tasks: one planned, one reallocated with a replacement, both on C3 in Village B.
  const t1 = R.createTask(S, { campaign: 'C3', date: '2027-01-12', village: 'B', team: ['W2'], actor: 'plan' });
  if (!t1.error) {
    S = t1.state;
    const planned = S.tasks[S.tasks.length - 1];
    const t2 = R.createTask(S, { campaign: 'C3', date: '2027-01-13', village: 'B', team: ['W2'], actor: 'plan' });
    if (!t2.error) {
      S = t2.state;
      const toMove = S.tasks[S.tasks.length - 1];
      const ro = R.reallocate(S, toMove.id, ['W4'], 'Joseph is on leave that day.', 'plan');
      if (!ro.error) S = ro.state;
    }
    void planned;
  }

  S.today = '2027-01-10';
  return S;
}
