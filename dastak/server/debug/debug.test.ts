import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, test } from 'node:test';

import type { VisitResult } from '../../contracts';
import { skipSentRefs, visitSentRefs, type StoredVisit } from '../db/visits';
import type { CheckedVisit } from './check';
import type { RawPage } from './raw';
import { createApp } from '../index';
import type { HcmSearcher } from './hcm-search';
import { resetLoginThrottle, safeEqual } from './session';

const PASSWORD = 'test-only-password';
const SECRET_BODY = 'SECRET-HCM-ERROR-BODY authToken=abc123';

interface Call {
  path: string;
  entity: Record<string, unknown>;
  params: Record<string, string | number | boolean>;
}

/**
 * A fake HCM. Filters on any criteria field the record carries (and ignores the
 * rest), pages by limit/offset and reports `TotalCount`, like the real search.
 */
function fakeHcm(opts: { records?: Record<string, unknown[]>; fail?: boolean } = {}) {
  const calls: Call[] = [];
  const plural: Record<string, string> = {
    Household: 'Households', HouseholdMember: 'HouseholdMembers',
    ProjectBeneficiary: 'ProjectBeneficiaries', Task: 'Tasks', HFReferral: 'HFReferrals',
    Individual: 'Individual',
  };
  const searcher: HcmSearcher = {
    tenantId: 'kb',
    async rawPost<T>(path: string, entity: Record<string, unknown>, _step: string, params: Record<string, string | number | boolean> = {}) {
      calls.push({ path, entity, params });
      if (opts.fail) throw new Error(SECRET_BODY);
      const key = Object.keys(entity)[0]!;
      const criteria = entity[key] as Record<string, unknown>;
      const rows = (opts.records?.[key] ?? []).filter((record) =>
        Object.entries(criteria).every(([field, wanted]) => {
          const have = (record as Record<string, unknown>)[field];
          if (have === undefined) return true;
          return Array.isArray(wanted) ? wanted.includes(have) : wanted === have;
        }),
      );
      const offset = Number(params.offset ?? 0);
      const limit = Number(params.limit ?? 100);
      return { [plural[key]!]: rows.slice(offset, offset + limit), TotalCount: rows.length } as T;
    },
  };
  return { searcher, calls };
}

function storedVisit(visitId: string, sent: StoredVisit['sentRefs']): StoredVisit {
  return {
    visitId, kind: 'visit', workerId: 'w', recordedAt: '2026-12-23T10:00:00.000Z', lat: 0, lng: 0,
    scenarioId: 'normal_delivery', hcmOutcome: '', skipReason: null, skipSpokenReason: null,
    headName: '', children: [], sop: [], sopBreaches: [], result: null, hcmRefs: {}, sentRefs: sent,
  };
}

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
let hcm = fakeHcm();
let visits: StoredVisit[] = [];

beforeEach(async () => {
  process.env.CHECK_PASSWORD = PASSWORD;
  resetLoginThrottle();
  hcm = fakeHcm();
  visits = [];
  server = createApp({ debug: { searcher: () => hcm.searcher, visits: () => visits } }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.close();
  delete process.env.CHECK_PASSWORD;
});

async function login(password = PASSWORD): Promise<{ status: number; cookie: string; setCookie: string }> {
  const res = await fetch(`${base}/hcm-check/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { status: res.status, cookie: setCookie.split(';')[0]!, setCookie };
}
const get = (path: string, cookie?: string) =>
  fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });

// -- protection --------------------------------------------------------------

test('every /api/debug route is 404 without a session', async () => {
  for (const path of ['/api/debug/hcm-check', '/api/debug/hcm-raw?entity=task', '/api/debug/anything']) {
    assert.equal((await get(path)).status, 404, path);
    assert.equal((await get(path, 'dastak_check=9999999999999.bad')).status, 404, `${path} forged`);
  }
  assert.equal(hcm.calls.length, 0, 'HCM was not called');
});

test('wrong password is 401 with no cookie; right password sets an httpOnly cookie', async () => {
  const bad = await login('nope');
  assert.equal(bad.status, 401);
  assert.equal(bad.setCookie, '');

  const good = await login();
  assert.equal(good.status, 204);
  assert.match(good.setCookie, /HttpOnly/);
  assert.match(good.setCookie, /SameSite=Strict/);
  assert.equal((await get('/api/debug/hcm-check', good.cookie)).status, 200);
});

test('safeEqual accepts only the exact password, of any length', async () => {
  assert.equal(safeEqual(PASSWORD, PASSWORD), true);
  assert.equal(safeEqual('x'.repeat(PASSWORD.length), PASSWORD), false, 'same length, wrong');
  assert.equal(safeEqual(PASSWORD + 'x', PASSWORD), false, 'longer');
  assert.equal(safeEqual(PASSWORD.slice(0, -1), PASSWORD), false, 'shorter');
  assert.equal(safeEqual('', PASSWORD), false, 'empty');

  // And through the login route.
  assert.equal((await login('x'.repeat(PASSWORD.length))).status, 401);
  assert.equal((await login(PASSWORD + 'x')).status, 401);
  assert.equal((await login(PASSWORD)).status, 204);
});

test('with CHECK_PASSWORD unset nothing can be opened', async () => {
  const { cookie } = await login();
  delete process.env.CHECK_PASSWORD;
  assert.equal((await login('')).status, 404);
  assert.equal((await get('/api/debug/hcm-check', cookie)).status, 404);
});

test('changing the password invalidates old cookies', async () => {
  const { cookie } = await login();
  process.env.CHECK_PASSWORD = 'another';
  assert.equal((await get('/api/debug/hcm-check', cookie)).status, 404);
});

test('repeated wrong passwords are throttled', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login('nope')).status, 401);
  assert.equal((await login()).status, 429);
});

// -- hcm-check ---------------------------------------------------------------

test('hcm-check reports found and missing records per entity, with HCM ids and task status', async () => {
  const sent = {
    household: ['dastak-v1-hh'], individual: ['dastak-v1-i0'], member: ['dastak-v1-m0'],
    beneficiary: ['dastak-v1-pb0'], task: ['dastak-v1-pt0'], referral: ['dastak-v1-r1'],
  };
  visits = [storedVisit('v1', sent)];
  hcm = fakeHcm({
    records: {
      Household: [{ id: 'h-1', clientReferenceId: 'dastak-v1-hh' }],
      Individual: [{ id: 'i-1', clientReferenceId: 'dastak-v1-i0' }],
      HouseholdMember: [{ id: 'm-1', clientReferenceId: 'dastak-v1-m0' }],
      ProjectBeneficiary: [{ id: 'b-1', clientReferenceId: 'dastak-v1-pb0' }],
      Task: [{ id: 't-1', clientReferenceId: 'dastak-v1-pt0', status: 'ADMINISTRATION_SUCCESS' }],
      // no referral in HCM
    },
  });
  const { cookie } = await login();
  const res = await get('/api/debug/hcm-check?limit=5', cookie);
  assert.equal(res.status, 200);
  const { visits: out } = (await res.json()) as { visits: CheckedVisit[] };

  assert.equal(out.length, 1);
  assert.equal(out[0]!.visitId, 'v1');
  assert.equal(out[0]!.time, '2026-12-23T10:00:00.000Z');
  assert.equal(out[0]!.scenario, 'normal_delivery');
  assert.equal(out[0]!.allFound, false);
  assert.deepEqual(out[0]!.entities.household.records, [{ clientReferenceId: 'dastak-v1-hh', found: true, hcmId: 'h-1' }]);
  assert.deepEqual(out[0]!.entities.task.records, [
    { clientReferenceId: 'dastak-v1-pt0', found: true, hcmId: 't-1', status: 'ADMINISTRATION_SUCCESS' },
  ]);
  assert.deepEqual(out[0]!.entities.referral.records, [{ clientReferenceId: 'dastak-v1-r1', found: false, hcmId: null }]);

  // One search per entity that has references, each a search endpoint, by clientReferenceId.
  assert.equal(hcm.calls.length, 6);
  assert.ok(hcm.calls.every((c) => c.path.endsWith('_search')));
  assert.ok(hcm.calls.some((c) => c.path === '/referralmanagement/hf-referral/v1/_search'));
});

test('hcm-check marks a visit allFound when everything is there', async () => {
  visits = [storedVisit('v2', { ...skipSentRefs('v2') })];
  hcm = fakeHcm({
    records: {
      Household: [{ id: 'h', clientReferenceId: 'dastak-v2-hh' }],
      Individual: [{ id: 'i', clientReferenceId: 'dastak-v2-i0' }],
      HouseholdMember: [{ id: 'm', clientReferenceId: 'dastak-v2-m0' }],
      ProjectBeneficiary: [{ id: 'b', clientReferenceId: 'dastak-v2-pb0' }],
      Task: [{ id: 't', clientReferenceId: 'dastak-v2-pt0', status: 'CLOSED_HOUSEHOLD' }],
    },
  });
  const { cookie } = await login();
  const { visits: out } = (await (await get('/api/debug/hcm-check', cookie)).json()) as { visits: CheckedVisit[] };
  assert.equal(out[0]!.allFound, true);
  assert.equal(out[0]!.entities.task.records[0]?.status, 'CLOSED_HOUSEHOLD');
  assert.equal(hcm.calls.length, 5, 'no referral search when none was sent');
});

test('hcm-check never shows an HCM error body or token', async () => {
  visits = [storedVisit('v3', skipSentRefs('v3'))];
  hcm = fakeHcm({ fail: true });
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => errors.push(args.join(' '));
  try {
    const { cookie } = await login();
    const res = await get('/api/debug/hcm-check', cookie);
    const text = await res.text();
    assert.ok(!text.includes('SECRET') && !text.includes('abc123'), 'response is clean');
    const body = JSON.parse(text) as { visits: CheckedVisit[] };
    assert.equal(body.visits[0]!.allFound, false);
    assert.equal(body.visits[0]!.entities.household.lookupFailed, true);
  } finally {
    console.error = original;
  }
  assert.ok(errors.every((line) => !line.includes('SECRET')), 'log is clean');
});

test('hcm-check without a live HCM answers "lookup failed"', async () => {
  server.close();
  server = createApp({ debug: { searcher: () => null, visits: () => visits } }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { cookie } = await login();
  const res = await get('/api/debug/hcm-check', cookie);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'lookup failed' });
});

// -- hcm-raw -----------------------------------------------------------------

test('hcm-raw validates the entity and clamps paging', async () => {
  const { cookie } = await login();
  assert.equal((await get('/api/debug/hcm-raw', cookie)).status, 400);
  assert.equal((await get('/api/debug/hcm-raw?entity=project', cookie)).status, 400);

  const body = (await (await get('/api/debug/hcm-raw?entity=household&limit=9999&offset=-3', cookie)).json()) as RawPage;
  assert.equal(body.limit, 200);
  assert.equal(body.offset, 0);
});

test('hcm-raw returns key fields, newest first, with the total, paging and the full record', async () => {
  const tasks = [
    { id: 'old', clientReferenceId: 'dastak-a-pt0', status: 'BENEFICIARY_ABSENT', auditDetails: { createdTime: 1000 } },
    { id: 'new', clientReferenceId: 'other-1', status: 'ADMINISTRATION_SUCCESS', auditDetails: { createdTime: 3000 }, extra: { deep: true } },
    { id: 'mid', clientReferenceId: 'dastak-a-pt1', status: 'BENEFICIARY_REFUSED', auditDetails: { createdTime: 2000 } },
  ];
  hcm = fakeHcm({ records: { Task: tasks } });
  const { cookie } = await login();
  const body = (await (await get('/api/debug/hcm-raw?entity=task&limit=2&offset=0', cookie)).json()) as RawPage;
  assert.equal(body.total, 3);
  assert.equal(body.capped, false);
  assert.deepEqual(body.rows.map((r) => r.id), ['new', 'mid']);
  assert.equal(body.rows[0]!.label, 'ADMINISTRATION_SUCCESS');
  assert.equal(body.rows[0]!.dastak, false);
  assert.equal(body.rows[1]!.dastak, true);
  assert.deepEqual(body.rows[0]!.record.extra, { deep: true });

  const next = (await (await get('/api/debug/hcm-raw?entity=task&limit=2&offset=2', cookie)).json()) as RawPage;
  assert.deepEqual(next.rows.map((r) => r.id), ['old']);

  // A read-only search of the task endpoint, limited to the campaign's project.
  assert.ok(hcm.calls.every((c) => c.path === '/project/task/v1/_search'));
  assert.ok(Array.isArray((hcm.calls[0]!.entity.Task as { projectId: string[] }).projectId));
});

test('hcm-raw scopes households by boundary and reaches members and individuals through them', async () => {
  hcm = fakeHcm({
    records: {
      Household: [{ id: 'h1', auditDetails: { createdTime: 1 } }],
      HouseholdMember: [
        { id: 'm1', householdId: 'h1', individualId: 'i1', auditDetails: { createdTime: 5 } },
        { id: 'm-other', householdId: 'elsewhere', individualId: 'i9' },
      ],
      Individual: [
        { id: 'i1', name: { givenName: 'Test' }, auditDetails: { createdTime: 9 } },
        { id: 'i9', name: { givenName: 'Other' } },
      ],
    },
  });
  const { cookie } = await login();
  const members = (await (await get('/api/debug/hcm-raw?entity=member', cookie)).json()) as RawPage;
  assert.deepEqual(members.rows.map((r) => r.id), ['m1']);
  const people = (await (await get('/api/debug/hcm-raw?entity=individual', cookie)).json()) as RawPage;
  assert.deepEqual(people.rows.map((r) => r.id), ['i1']);
  assert.equal(people.rows[0]!.label, 'Test');

  const household = hcm.calls.find((c) => 'Household' in c.entity)!;
  assert.ok((household.entity.Household as { boundaryCode?: string }).boundaryCode, 'households are boundary-filtered');
  for (const call of hcm.calls.filter((c) => 'HouseholdMember' in c.entity)) {
    assert.deepEqual((call.entity.HouseholdMember as { householdId: string[] }).householdId, ['h1']);
  }
  for (const call of hcm.calls.filter((c) => 'Individual' in c.entity)) {
    assert.deepEqual((call.entity.Individual as { id: string[] }).id, ['i1']);
  }
});

test('hcm-raw filters referrals by project, as a string', async () => {
  const { cookie } = await login();
  await get('/api/debug/hcm-raw?entity=referral', cookie);
  const criteria = hcm.calls[0]!.entity.HFReferral as { projectId: unknown };
  assert.equal(typeof criteria.projectId, 'string');
  assert.equal(hcm.calls[0]!.path, '/referralmanagement/hf-referral/v1/_search');
});

test('hcm-raw says "lookup failed" and leaks nothing when HCM fails', async () => {
  hcm = fakeHcm({ fail: true });
  const original = console.error;
  console.error = () => {};
  try {
    const { cookie } = await login();
    const res = await get('/api/debug/hcm-raw?entity=individual', cookie);
    const text = await res.text();
    assert.equal(res.status, 502);
    assert.equal(text, JSON.stringify({ error: 'lookup failed' }));
  } finally {
    console.error = original;
  }
});

// -- the references a push uses ------------------------------------------------

test('visitSentRefs lists exactly what writeVisit writes', () => {
  const result = {
    individuals: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
    delivery: [
      { individualIndex: 1, status: 'delivered' },
      { individualIndex: 2, status: 'referred', referralReason: 'fever' },
      { individualIndex: 3, status: 'not_due' },
      { individualIndex: 0, status: 'delivered', referralReason: 'vomiting' },
    ],
  } as unknown as VisitResult;
  const refs = visitSentRefs('v9', result);
  assert.deepEqual(refs.household, ['dastak-v9-hh']);
  assert.equal(refs.individual?.length, 4);
  assert.equal(refs.member?.length, 4);
  assert.deepEqual(refs.beneficiary, ['dastak-v9-pb1', 'dastak-v9-pb2', 'dastak-v9-pb0']);
  assert.deepEqual(refs.task, ['dastak-v9-pt1', 'dastak-v9-pt0']);
  assert.deepEqual(refs.referral, ['dastak-v9-r2', 'dastak-v9-r0']);
});
