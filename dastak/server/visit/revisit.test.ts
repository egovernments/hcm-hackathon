/** Confirm on a revisit, through the real route and write plan on the fixture client. */

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { test } from 'node:test';

import type { VisitResult } from '../../contracts';
import { FIXTURE_HOUSEHOLD, getHcmClient, resetHcmClient } from '../hcm';
import type { ExistingMember } from '../hcm';
import { createApp } from '../index';

const member = (name: string, over: Partial<ExistingMember> = {}): ExistingMember => ({
  individual: { id: `ind-${name}`, clientReferenceId: `ref-${name}`, name },
  isHeadOfHousehold: false,
  beneficiary: null,
  dosed: false,
  ...over,
});
const beneficiary = (name: string) => ({
  id: `ben-${name}`,
  clientReferenceId: `ben-ref-${name}`,
  projectId: 'fixture-project-0001',
});

/** Arjun already dosed, Diya absent last time, Meena not yet recorded. */
const result: VisitResult = {
  household: { headName: 'Suresh', memberCount: 4, landmark: '', boundaryCode: '', lat: 1, lng: 2 },
  individuals: [
    { name: 'Suresh', isHead: true, age: 34 },
    { name: 'Arjun', isHead: false, age: 1.5 },
    { name: 'Diya', isHead: false, age: 3 },
    { name: 'Meena', isHead: false, age: 2 },
  ],
  scenario: { id: 'normal_delivery', confidence: 1 },
  sop: [],
  delivery: [1, 2, 3].map((individualIndex) => ({
    individualIndex,
    product: 'SPAQ 2',
    status: 'delivered' as const,
  })),
  eligibility: [1, 2, 3].map((individualIndex) => ({
    individualIndex,
    sick: false,
    fever: false,
    spaqRecently: false,
  })),
  gaps: [],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: '',
};

test('confirm on a revisit adds to the recorded household only', async (t) => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  process.env.DASTAK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dastak-')), 'v.db');
  resetHcmClient();
  const client = getHcmClient();

  t.mock.method(client, 'readHousehold', async () => ({
    household: { ...FIXTURE_HOUSEHOLD },
    members: [
      member('Suresh', { isHeadOfHousehold: true }),
      member('Arjun', { beneficiary: beneficiary('Arjun'), dosed: true }),
      member('Diya', { beneficiary: beneficiary('Diya') }),
    ],
  }));
  const households = t.mock.method(client, 'createHousehold');
  const individuals = t.mock.method(client, 'createIndividual');
  const members = t.mock.method(client, 'addMember');
  const beneficiaries = t.mock.method(client, 'createBeneficiary');
  const tasks = t.mock.method(client, 'createTask');

  const server = createApp().listen(0);
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api/visit/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capture: { visitId: 'revisit-1', transcript: 'x', householdId: FIXTURE_HOUSEHOLD.id },
      result,
    }),
  });

  assert.equal(res.status, 200);
  assert.equal(households.mock.callCount(), 0);
  assert.deepEqual(individuals.mock.calls.map((c) => c.arguments[0]!.name), ['Meena']);
  assert.equal(members.mock.callCount(), 1);
  assert.equal(members.mock.calls[0]!.arguments[0]!.householdId, FIXTURE_HOUSEHOLD.id);
  assert.equal(members.mock.calls[0]!.arguments[0]!.isHeadOfHousehold, false);
  // Diya and Arjun have a beneficiary already; only Meena needs one.
  assert.equal(beneficiaries.mock.callCount(), 1);
  // Arjun is already dosed: tasks for Diya and Meena only.
  assert.equal(tasks.mock.callCount(), 2);
});

test('a referral for an already dosed child is written, with no second task', async (t) => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  resetHcmClient();
  const client = getHcmClient();
  t.mock.method(client, 'readHousehold', async () => ({
    household: { ...FIXTURE_HOUSEHOLD },
    members: [member('Arjun', { beneficiary: beneficiary('Arjun'), dosed: true })],
  }));
  const tasks = t.mock.method(client, 'createTask');
  const referrals = t.mock.method(client, 'createReferral');

  await client.writeVisit(
    {
      visitId: 'revisit-3',
      workerId: '',
      startedAt: '',
      endedAt: '',
      gps: { lat: 1, lng: 2, accuracyM: 5 },
      doorwayFrame: '',
      frames: [],
      transcript: 'x',
      round: 1,
      householdId: FIXTURE_HOUSEHOLD.id,
    },
    {
      ...result,
      individuals: result.individuals.slice(0, 2),
      delivery: [{ ...result.delivery[0]!, referralReason: 'allergic_reaction' }],
    },
  );

  assert.equal(tasks.mock.callCount(), 0);
  assert.equal(referrals.mock.callCount(), 1);
});

test('the pack handed over is the one written to HCM', async (t) => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  resetHcmClient();
  const client = getHcmClient();
  const tasks = t.mock.method(client, 'createTask');

  await client.writeVisit(
    {
      visitId: 'pack-1',
      workerId: '',
      startedAt: '',
      endedAt: '',
      gps: { lat: 1, lng: 2, accuracyM: 5 },
      doorwayFrame: '',
      frames: [],
      transcript: 'x',
      round: 1,
    },
    {
      ...result,
      individuals: result.individuals.slice(0, 2),
      delivery: [{ ...result.delivery[0]!, packGiven: 'SPAQ 1' }],
    },
  );

  assert.equal(
    tasks.mock.calls[0]!.arguments[0]!.resources[0]!.productVariantId,
    'fixture-variant-SPAQ 1',
  );
});

test('a revisit whose household cannot be read writes nothing', async (t) => {
  process.env.DASTAK_HCM_CLIENT = 'fixture';
  resetHcmClient();
  const client = getHcmClient();
  const households = t.mock.method(client, 'createHousehold');
  const individuals = t.mock.method(client, 'createIndividual');
  await assert.rejects(
    client.writeVisit(
      {
        visitId: 'revisit-2',
        workerId: '',
        startedAt: '',
        endedAt: '',
        gps: { lat: 1, lng: 2, accuracyM: 5 },
        doorwayFrame: '',
        frames: [],
        transcript: 'x',
        round: 1,
        householdId: 'no-such-household',
      },
      result,
    ),
  );
  assert.equal(households.mock.callCount() + individuals.mock.callCount(), 0);
});
