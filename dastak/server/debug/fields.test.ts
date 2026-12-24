import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, test } from 'node:test';

import type { StoredVisit } from '../db/visits';
import { createApp } from '../index';
import { checklistRows, classify, flatten, loadFieldRules, type FieldRow } from './field-rules';
import { visitFields, type VisitFields } from './fields';
import type { HcmSearcher } from './hcm-search';
import { resetLoginThrottle } from './session';

const PASSWORD = 'test-only-password';
const SECRET_BODY = 'SECRET-HCM-ERROR-BODY authToken=abc123';
const rules = loadFieldRules();

const row = (rows: FieldRow[], path: string) => rows.find((r) => r.path === path);

// -- the fixture visit: synthetic, made-up names only -------------------------
//
// v1: one household (memberCount missing: a mandatory HCM field left empty),
// two children. Child 0 was dosed and its task carries the eligibility answers
// under the question codes; child 1 was dosed with no eligibility answers.

const HH = {
  id: 'H-1', tenantId: 'kb', clientReferenceId: 'dastak-v1-hh', memberCount: null, householdType: null,
  rowVersion: 1, isDeleted: false, auditDetails: { createdBy: 'u', createdTime: 1 },
  address: { id: 'A-1', tenantId: 'kb', latitude: 12.9, longitude: 77.5, doorNo: null, locality: { code: 'TEST_LOCALITY', name: null } },
};
const child = (i: number, given: string) => ({
  id: `I-${i}`, tenantId: 'kb', clientReferenceId: `dastak-v1-i${i}`, individualId: `IND-${i}`,
  name: { givenName: given, familyName: null, otherNames: null }, dateOfBirth: '01/01/2025', gender: 'FEMALE',
  identifiers: [{ id: `ID-${i}`, identifierType: 'SYSTEM_GENERATED', identifierId: `IND-${i}` }], someNewField: 'x',
});
const answers = (values: string[]) => ({
  schema: 'Task', version: 1,
  fields: [{ key: 'scenario', value: 'normal_delivery' }, ...values.map((v, n) => ({ key: `ec${n + 1}`, value: v }))],
});
const task = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `T-${i}`, tenantId: 'kb', clientReferenceId: `dastak-v1-pt${i}`, projectId: 'P-1',
  projectBeneficiaryClientReferenceId: `dastak-v1-pb${i}`, projectBeneficiaryId: null, status: 'ADMINISTRATION_SUCCESS',
  resources: [{ tenantId: 'kb', productVariantId: 'PV-2', quantity: 1, isDelivered: true, deliveryComment: null }],
  address: { tenantId: 'kb', latitude: 12.9, longitude: 77.5, locality: { code: 'TEST_LOCALITY' } },
  ...extra,
});

const RECORDS: Record<string, unknown[]> = {
  Household: [HH],
  Individual: [child(0, 'Testchild Alpha'), child(1, 'Testchild Beta')],
  HouseholdMember: [0, 1].map((i) => ({
    id: `M-${i}`, tenantId: 'kb', clientReferenceId: `dastak-v1-m${i}`, householdClientReferenceId: 'dastak-v1-hh',
    householdId: 'H-1', individualClientReferenceId: `dastak-v1-i${i}`, individualId: null, isHeadOfHousehold: i === 0,
  })),
  ProjectBeneficiary: [0, 1].map((i) => ({
    id: `B-${i}`, tenantId: 'kb', clientReferenceId: `dastak-v1-pb${i}`, projectId: 'P-1',
    beneficiaryClientReferenceId: `dastak-v1-i${i}`, beneficiaryId: `I-${i}`, dateOfRegistration: 1, tag: null,
  })),
  Task: [task(0, { additionalFields: answers(['NO', 'NO', 'YES', 'NO']) }), task(1, { additionalFields: answers([]) })],
  Service: [{ id: 'S-1', serviceDefId: 'SD-1', referenceId: 'B-0', attributes: [{ attributeCode: 'Q1', value: { value: 'YES' } }] }],
  ServiceDefinition: [{ id: 'SD-1', code: 'TEST.OTHER_CHECKLIST.WORKER', attributes: [{ code: 'Q1', required: true }, { code: 'Q2', required: true }] }],
};

function storedVisit(): StoredVisit {
  return {
    visitId: 'v1', kind: 'visit', workerId: 'w', recordedAt: '2026-12-23T10:00:00.000Z', lat: 0, lng: 0,
    scenarioId: 'normal_delivery', hcmOutcome: '', skipReason: null, skipSpokenReason: null,
    headName: '', children: [], sop: [], sopBreaches: [], result: null, hcmRefs: {},
    sentRefs: {
      household: ['dastak-v1-hh'], individual: ['dastak-v1-i0', 'dastak-v1-i1'], member: ['dastak-v1-m0', 'dastak-v1-m1'],
      beneficiary: ['dastak-v1-pb0', 'dastak-v1-pb1'], task: ['dastak-v1-pt0', 'dastak-v1-pt1'], referral: [],
    },
  };
}

/** A fake HCM: filters on `clientReferenceId`, `referenceIds` or `ids`, like the real searches. */
function fakeHcm(opts: { fail?: boolean } = {}) {
  const paths: string[] = [];
  const plural: Record<string, string> = {
    Household: 'Households', HouseholdMember: 'HouseholdMembers', ProjectBeneficiary: 'ProjectBeneficiaries',
    Task: 'Tasks', HFReferral: 'HFReferrals', Individual: 'Individual',
  };
  const searcher: HcmSearcher = {
    tenantId: 'kb',
    async rawPost<T>(path: string, entity: Record<string, unknown>) {
      paths.push(path);
      if (opts.fail) throw new Error(SECRET_BODY);
      if ('ServiceCriteria' in entity) {
        const ids = (entity.ServiceCriteria as { referenceIds: string[] }).referenceIds;
        return { Services: (RECORDS.Service as Array<{ referenceId: string }>).filter((s) => ids.includes(s.referenceId)) } as T;
      }
      if ('ServiceDefinitionCriteria' in entity) {
        const ids = (entity.ServiceDefinitionCriteria as { ids: string[] }).ids;
        return { ServiceDefinitions: (RECORDS.ServiceDefinition as Array<{ id: string }>).filter((d) => ids.includes(d.id)) } as T;
      }
      const key = Object.keys(entity)[0]!;
      const wanted = (entity[key] as { clientReferenceId: string[] }).clientReferenceId;
      const rows = (RECORDS[key] ?? []).filter((r) => wanted.includes((r as { clientReferenceId: string }).clientReferenceId));
      return { [plural[key]!]: rows } as T;
    },
  };
  return { searcher, paths };
}

// -- the mandatory / missing logic -------------------------------------------

test('flatten names additionalFields entries by key and keeps empty values as HCM returned them', () => {
  const leaves = flatten(task(1, { additionalFields: answers([]), address: null }));
  assert.deepEqual(leaves.find((l) => l.path === 'additionalFields[scenario]'), { path: 'additionalFields[scenario]', value: 'normal_delivery' });
  assert.deepEqual(leaves.find((l) => l.path === 'resources[0].quantity'), { path: 'resources[0].quantity', value: 1 });
  assert.deepEqual(leaves.find((l) => l.path === 'address'), { path: 'address', value: null });
});

test('a mandatory field that is empty comes first, marked missing, with its source', () => {
  const rows = classify('household', HH, rules);
  assert.equal(rows[0]!.path, 'memberCount');
  assert.equal(rows[0]!.status, 'missing');
  assert.equal(rows[0]!.mandatory, 'Yes');
  assert.deepEqual(rows[0]!.sources, ['HCM', 'SMC campaign']);
  assert.equal(rows.filter((r) => r.status === 'missing').length, 1);

  assert.equal(row(rows, 'address.locality.code')!.status, 'ok');
  assert.equal(row(rows, 'address.latitude')!.status, 'ok');
  assert.deepEqual(row(rows, 'address.latitude')!.sources, ['SMC campaign']);
  // Optional fields carry no status; every returned field is listed.
  assert.equal(row(rows, 'householdType')!.mandatory, 'No');
  assert.equal(row(rows, 'householdType')!.status, null);
  assert.equal(row(rows, 'auditDetails.createdBy')!.mandatory, 'No');
  assert.equal(row(rows, 'address.doorNo')!.status, null);
});

test('a field no rule covers is Unconfirmed, never guessed', () => {
  const rows = classify('individual', child(0, 'Testchild Alpha'), rules);
  assert.equal(row(rows, 'someNewField')!.mandatory, 'Unconfirmed');
  assert.equal(row(rows, 'someNewField')!.status, null);
  // The campaign form requires a family name; Dastak sends none.
  assert.equal(row(rows, 'name.familyName')!.status, 'missing');
  assert.equal(rows[0]!.path, 'name.familyName');
  assert.equal(row(rows, 'name.givenName')!.status, 'ok');
});

test('a mandatory field HCM did not return at all is added as missing', () => {
  const rows = classify('referral', { id: 'R-1', tenantId: 'kb', clientReferenceId: 'dastak-v1-r0', symptom: 'SICK', projectId: 'P-1' }, rules);
  const missing = rows.filter((r) => r.status === 'missing').map((r) => r.path);
  assert.deepEqual(missing, ['projectFacilityId', 'additionalFields[referredBy]', 'additionalFields[boundaryCode]']);
  assert.equal(row(rows, 'projectFacilityId')!.returned, false);
  assert.equal(row(rows, 'symptom')!.status, 'ok');
});

test('one-of links pass when either is set and fail when neither is', () => {
  const ok = classify('member', { clientReferenceId: 'c', householdId: null, householdClientReferenceId: 'h', individualClientReferenceId: 'i', isHeadOfHousehold: true }, rules);
  assert.equal(row(ok, 'householdId')!.status, 'ok');
  assert.equal(row(ok, 'householdClientReferenceId')!.status, 'ok');
  assert.equal(row(ok, 'individualId or individualClientReferenceId'), undefined);

  const bad = classify('member', { clientReferenceId: 'c', isHeadOfHousehold: false }, rules);
  assert.equal(row(bad, 'householdId or householdClientReferenceId')!.status, 'missing');
});

test('task resources are mandatory only for a status that carries them', () => {
  assert.equal(row(classify('task', task(0, { resources: [] }), rules), 'resources')!.status, 'missing');
  assert.equal(row(classify('task', task(0, { resources: [], status: 'BENEFICIARY_REFUSED' }), rules), 'resources')!.status, null);
  const rows = classify('task', task(0, { resources: [{ tenantId: 'kb', productVariantId: 'PV', quantity: null, isDelivered: true }] }), rules);
  assert.equal(row(rows, 'resources[0].quantity')!.status, 'missing');
  assert.equal(row(rows, 'resources[0].productVariantId')!.status, 'ok');
});

test('a gated question is required only when its gate allows it', () => {
  const eligibility = rules.checklists.find((c) => c.id === 'eligibility')!;
  assert.deepEqual(eligibility.questions.map((q) => q.code), ['ec1', 'ec2', 'ec3', 'ec4', 'ec5']);
  const saved = (code: string, value: string) => [code, { value, savedIn: `task.additionalFields[${code}]` }] as const;
  const rows = checklistRows(eligibility, new Map([saved('ec1', 'NO'), saved('ec2', 'NO'), saved('ec3', 'YES'), saved('ec5', 'NO')]));
  assert.equal(rows.find((r) => r.code === 'ec4')!.status, null, 'ec4 is not asked when ec3 is YES');
  assert.equal(rows.find((r) => r.code === 'ec4')!.required, 'Yes, if ec3 is NO');
  assert.ok(rows.filter((r) => r.code !== 'ec4').every((r) => r.status === 'ok'));

  const none = checklistRows(eligibility, new Map());
  assert.ok(none.every((r) => r.status === 'missing' && r.answer === null && r.savedIn === null));
});

// -- the endpoint ------------------------------------------------------------

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
let hcm = fakeHcm();

beforeEach(async () => {
  process.env.CHECK_PASSWORD = PASSWORD;
  resetLoginThrottle();
  hcm = fakeHcm();
  server = createApp({
    debug: { searcher: () => hcm.searcher, visits: () => [storedVisit()], visit: (id) => (id === 'v1' ? storedVisit() : null) },
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.close();
  delete process.env.CHECK_PASSWORD;
});

async function cookie(): Promise<string> {
  const res = await fetch(`${base}/hcm-check/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }),
  });
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const get = (path: string, c?: string) => fetch(`${base}${path}`, { headers: c ? { cookie: c } : {} });

test('hcm-fields is 404 without a session and calls nothing', async () => {
  assert.equal((await get('/api/debug/hcm-fields?visitId=v1')).status, 404);
  assert.equal(hcm.paths.length, 0);
});

test('hcm-fields needs a visitId and answers 404 for an unknown visit', async () => {
  const c = await cookie();
  assert.equal((await get('/api/debug/hcm-fields', c)).status, 400);
  const res = await get('/api/debug/hcm-fields?visitId=nope', c);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'visit not found' });
});

test('hcm-fields returns every record, the missing mandatory field, and the eligibility gap', async () => {
  const res = await get('/api/debug/hcm-fields?visitId=v1', await cookie());
  assert.equal(res.status, 200);
  const out = (await res.json()) as VisitFields;

  assert.equal(out.visitId, 'v1');
  assert.deepEqual(out.lookupFailed, []);
  assert.deepEqual(out.records.map((r) => r.clientReferenceId), [
    'dastak-v1-hh', 'dastak-v1-i0', 'dastak-v1-i1', 'dastak-v1-m0', 'dastak-v1-m1',
    'dastak-v1-pb0', 'dastak-v1-pb1', 'dastak-v1-pt0', 'dastak-v1-pt1',
  ]);
  const household = out.records[0]!;
  assert.equal(household.found, true);
  assert.equal(household.hcmId, 'H-1');
  assert.equal(household.missingCount, 1);
  assert.equal(household.fields[0]!.path, 'memberCount');
  assert.equal(household.fields[0]!.status, 'missing');
  // Values exactly as HCM returned them.
  assert.equal(out.records[7]!.fields.find((f) => f.path === 'additionalFields[ec1]')!.value, 'NO');

  const eligibility = out.checklists.filter((c) => c.checklistId === 'eligibility');
  assert.deepEqual(eligibility.map((c) => [c.childRef, c.saved]), [['dastak-v1-i0', true], ['dastak-v1-i1', false]]);
  const answered = eligibility[0]!.questions;
  assert.equal(answered.find((q) => q.code === 'ec1')!.answer, 'NO');
  assert.equal(answered.find((q) => q.code === 'ec1')!.savedIn, 'task.additionalFields[ec1]');
  assert.equal(answered.find((q) => q.code === 'ec5')!.status, 'missing', 'ec5 was not answered');
  assert.ok(eligibility[1]!.questions.every((q) => q.answer === null && q.status === 'missing'));

  // The other checklist record that references child 0's beneficiary.
  assert.deepEqual(out.services, [{
    serviceId: 'S-1', definition: 'TEST.OTHER_CHECKLIST.WORKER', referenceId: 'B-0',
    questions: [
      { code: 'Q1', required: 'Yes', answer: 'YES', status: 'ok' },
      { code: 'Q2', required: 'Yes', answer: null, status: 'missing' },
    ],
  }]);

  // Read-only: search endpoints only.
  assert.ok(hcm.paths.every((p) => p.endsWith('/_search')), hcm.paths.join(', '));
});

test('hcm-fields says lookup failed and never logs an HCM body', async () => {
  hcm = fakeHcm({ fail: true });
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args.join(' ')); };
  try {
    const res = await get('/api/debug/hcm-fields?visitId=v1', await cookie());
    const out = (await res.json()) as VisitFields;
    assert.equal(res.status, 200);
    assert.deepEqual([...out.lookupFailed].sort(), ['beneficiary', 'household', 'individual', 'member', 'service', 'task'].sort());
    assert.deepEqual(out.records, []);
    assert.ok(!JSON.stringify(out).includes('SECRET'));
  } finally {
    console.error = original;
  }
  assert.ok(logged.length > 0);
  assert.ok(logged.every((line) => !line.includes('SECRET') && !line.includes('abc123')), logged.join('\n'));
});

test('a referred child shows the eligibility answers saved on its referral', async () => {
  const visit = storedVisit();
  visit.sentRefs = { household: [], individual: ['dastak-v1-i0'], member: [], beneficiary: ['dastak-v1-pb0'], task: [], referral: ['dastak-v1-r0'] };
  const records: Record<string, unknown[]> = {
    Individual: [child(0, 'Testchild Alpha')],
    ProjectBeneficiary: [{ id: 'B-0', clientReferenceId: 'dastak-v1-pb0', projectId: 'P-1', beneficiaryClientReferenceId: 'dastak-v1-i0' }],
    HFReferral: [{ id: 'R-0', clientReferenceId: 'dastak-v1-r0', symptom: 'SICK', additionalFields: { schema: 'HFReferral', version: 1, fields: [{ key: 'ec1', value: 'YES' }, { key: 'ec2', value: 'NO' }] } }],
  };
  const plural: Record<string, string> = { Individual: 'Individual', ProjectBeneficiary: 'ProjectBeneficiaries', HFReferral: 'HFReferrals' };
  const searcher: HcmSearcher = {
    tenantId: 'kb',
    async rawPost<T>(_path: string, entity: Record<string, unknown>) {
      const key = Object.keys(entity)[0]!;
      if (key === 'ServiceCriteria') return { Services: [] } as T;
      if (key === 'ServiceDefinitionCriteria') return { ServiceDefinitions: [] } as T;
      const wanted = (entity[key] as { clientReferenceId: string[] }).clientReferenceId;
      return { [plural[key]!]: (records[key] ?? []).filter((r) => wanted.includes((r as { clientReferenceId: string }).clientReferenceId)) } as T;
    },
  };
  const out = await visitFields(searcher, visit, rules);
  const eligibility = out.checklists.filter((c) => c.checklistId === 'eligibility');
  assert.equal(eligibility.length, 1);
  assert.equal(eligibility[0]!.saved, true);
  const ec1 = eligibility[0]!.questions.find((q) => q.code === 'ec1')!;
  assert.deepEqual([ec1.answer, ec1.savedIn, ec1.status], ['YES', 'referral.additionalFields[ec1]', 'ok']);
  assert.equal(eligibility[0]!.questions.find((q) => q.code === 'ec3')!.status, 'missing');
  assert.equal(out.checklists.filter((c) => c.checklistId === 'delivery').length, 0, 'a referred child was not dosed');
});
