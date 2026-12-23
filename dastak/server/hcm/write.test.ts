/** Resends: `writeVisit` and `writeSkip` continue from the first record not yet saved. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import { HcmError, type ReferralInput, type TaskInput, type VisitLookup } from './client';
import { clientRef, REF_SUFFIX } from './refs';
import { writeSkip, writeVisit, type HcmWriter, type WriteContext } from './write';

const context: WriteContext = {
  projectId: 'test-project',
  boundaryCode: 'TEST_BOUNDARY',
  productVariantId: (name) => `variant-${name}`,
};

const capture: VisitCapture = {
  visitId: 'resend-1',
  workerId: '',
  startedAt: '',
  endedAt: '',
  gps: { lat: 1, lng: 2, accuracyM: 5 },
  doorwayFrame: '',
  frames: [],
  transcript: 'x',
  round: 1,
};

/** A made-up household: one adult, one child dosed. */
const result: VisitResult = {
  household: { headName: 'Test Head', memberCount: 2, landmark: '', boundaryCode: '', lat: 1, lng: 2 },
  individuals: [
    { name: 'Test Head', isHead: true, age: 34 },
    { name: 'Test Child', isHead: false, age: 2 },
  ],
  scenario: { id: 'normal_delivery', confidence: 1 },
  sop: [],
  delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'delivered' }],
  eligibility: [],
  gaps: [],
  hcmOutcome: 'delivered',
  allClear: true,
  summarySpoken: '',
};

const ref = (suffix: string, visitId = capture.visitId) => clientRef(visitId, suffix);

const empty = (): VisitLookup => ({
  household: null,
  individuals: [],
  members: [],
  beneficiaries: [],
  tasks: [],
  referrals: [],
});

/** What the household service answers to a second create of a household it has. */
const unhandled = () =>
  new HcmError(
    'create household: HTTP 400 An unhandled exception occurred on the server',
    'create household',
    400,
  );

/** A writer that records every create and answers `findVisit` from `lookups`, in turn. */
function fakeWriter(lookups: Array<VisitLookup | Error>) {
  const calls: string[] = [];
  const tasks: TaskInput[] = [];
  const referrals: ReferralInput[] = [];
  let id = 0;
  const next = (prefix: string) => `${prefix}-${(id += 1)}`;
  let lookupIndex = 0;
  const writer: HcmWriter = {
    readHousehold: async () => null,
    findVisit: async () => {
      const answer = lookups[Math.min(lookupIndex, lookups.length - 1)] ?? empty();
      lookupIndex += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    createIndividual: async (input) => {
      calls.push(`individual ${input.clientReferenceId}`);
      return { id: next('ind'), clientReferenceId: input.clientReferenceId, name: input.name };
    },
    createHousehold: async (input) => {
      calls.push(`household ${input.clientReferenceId}`);
      return {
        id: next('hh'),
        clientReferenceId: input.clientReferenceId,
        memberCount: input.memberCount,
        lat: input.lat,
        lng: input.lng,
      };
    },
    addMember: async (input) => {
      calls.push(`member ${input.clientReferenceId} of ${input.householdId ?? 'no id'}`);
      return {
        id: next('mem'),
        clientReferenceId: input.clientReferenceId,
        isHeadOfHousehold: input.isHeadOfHousehold,
      };
    },
    createBeneficiary: async (input) => {
      calls.push(`beneficiary ${input.clientReferenceId}`);
      return { id: next('pb'), clientReferenceId: input.clientReferenceId, projectId: input.projectId };
    },
    createTask: async (input) => {
      calls.push(`task ${input.clientReferenceId}`);
      tasks.push(input);
      return { id: next('pt'), clientReferenceId: input.clientReferenceId, status: input.status };
    },
    createReferral: async (input) => {
      calls.push(`referral ${input.clientReferenceId}`);
      referrals.push(input);
      return { id: next('r'), clientReferenceId: input.clientReferenceId, symptom: input.symptom };
    },
  };
  return { writer, calls, tasks, referrals };
}

test('a first send creates every record', async () => {
  const { writer, calls } = fakeWriter([empty()]);
  const receipt = await writeVisit(writer, context, capture, result);
  assert.deepEqual(calls, [
    `individual ${ref('i0')}`,
    `individual ${ref('i1')}`,
    `household ${ref('hh')}`,
    `member ${ref('m0')} of hh-3`,
    `member ${ref('m1')} of hh-3`,
    `beneficiary ${ref('pb1')}`,
    `task ${ref('pt1')}`,
  ]);
  assert.equal(receipt.children[0]?.alreadyPresent, false);
});

test('an absent child is filed with a status the sandbox can read, and no resources', async () => {
  // The 15:25 phone visit of 23 Dec: BENEFICIARY_ABSENT is not in the sandbox's
  // task model, so every save answered "status must not be null".
  const absent: VisitResult = {
    ...result,
    delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'absent' }],
    hcmOutcome: 'closed',
  };
  const { writer, tasks } = fakeWriter([empty()]);
  const receipt = await writeVisit(writer, context, capture, absent);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.status, 'NOT_ADMINISTERED');
  assert.deepEqual(tasks[0]!.resources, []);
  assert.equal(tasks[0]!.additionalFields?.['outcome'], 'absent');
  assert.equal(receipt.children[0]!.status, 'absent');
  assert.equal(receipt.children[0]!.task?.status, 'NOT_ADMINISTERED');
});

test('a resend after a stuck member write skips the household and continues', async () => {
  // The first attempt saved both individuals, the household and the head's
  // member before the second member write hung.
  const saved: VisitLookup = {
    ...empty(),
    household: { id: 'hh-saved', clientReferenceId: ref('hh'), memberCount: 2 },
    individuals: [
      { id: 'ind-a', clientReferenceId: ref('i0'), name: 'Test Head' },
      { id: 'ind-b', clientReferenceId: ref('i1'), name: 'Test Child' },
    ],
    members: [{ id: 'mem-a', clientReferenceId: ref('m0'), isHeadOfHousehold: true }],
  };
  const { writer, calls } = fakeWriter([saved]);
  writer.createHousehold = async () => {
    throw unhandled();
  };

  const receipt = await writeVisit(writer, context, capture, result);

  assert.deepEqual(calls, [
    // The household's real id, not the empty one a duplicate used to give.
    `member ${ref('m1')} of hh-saved`,
    `beneficiary ${ref('pb1')}`,
    `task ${ref('pt1')}`,
  ]);
  assert.equal(receipt.household?.id, 'hh-saved');
  assert.deepEqual(
    receipt.members.map((m) => m.id),
    ['mem-a', 'mem-1'],
  );
});

test('a resend of a visit fully saved creates nothing', async () => {
  const saved: VisitLookup = {
    household: { id: 'hh-saved', clientReferenceId: ref('hh'), memberCount: 2 },
    individuals: [
      { id: 'ind-a', clientReferenceId: ref('i0'), name: 'Test Head' },
      { id: 'ind-b', clientReferenceId: ref('i1'), name: 'Test Child' },
    ],
    members: [
      { id: 'mem-a', clientReferenceId: ref('m0'), isHeadOfHousehold: true },
      { id: 'mem-b', clientReferenceId: ref('m1'), isHeadOfHousehold: false },
    ],
    beneficiaries: [{ id: 'pb-b', clientReferenceId: ref('pb1'), projectId: 'test-project' }],
    tasks: [{ id: 'pt-b', clientReferenceId: ref('pt1'), status: 'ADMINISTRATION_SUCCESS' }],
    referrals: [],
  };
  const { writer, calls } = fakeWriter([saved]);
  const receipt = await writeVisit(writer, context, capture, result);
  assert.deepEqual(calls, []);
  assert.equal(receipt.children[0]?.alreadyPresent, true);
  assert.equal(receipt.children[0]?.task?.id, 'pt-b');
});

test('a create that fails but landed anyway is found on a second look', async () => {
  // Not there when first looked for; there once the create has failed.
  const landed: VisitLookup = {
    ...empty(),
    household: { id: 'hh-late', clientReferenceId: ref('hh'), memberCount: 2 },
  };
  const { writer, calls } = fakeWriter([empty(), landed]);
  writer.createHousehold = async () => {
    throw unhandled();
  };

  const receipt = await writeVisit(writer, context, capture, result);
  assert.equal(receipt.household?.id, 'hh-late');
  assert.ok(calls.includes(`member ${ref('m0')} of hh-late`));
});

test('a create that fails and is not there still fails the visit', async () => {
  const { writer } = fakeWriter([empty()]);
  writer.createHousehold = async () => {
    throw unhandled();
  };
  await assert.rejects(writeVisit(writer, context, capture, result), /unhandled exception/);
});

test('a lookup that fails falls back to sending every step', async () => {
  const { writer, calls } = fakeWriter([new HcmError('find visit: timed out', 'find visit')]);
  const receipt = await writeVisit(writer, context, capture, result);
  assert.equal(calls.length, 7);
  assert.ok(receipt.notes.some((note) => note.includes('could not check what HCM already holds')));
});

test('a skip resend continues from the first record not yet saved', async () => {
  const skip: SkipRecord = {
    visitId: 'skip-1',
    lat: 1,
    lng: 2,
    doorwayFrame: '',
    reason: 'closed',
    spokenReason: '',
    headName: 'Test Head',
    hcmOutcome: 'closed',
  };
  const saved: VisitLookup = {
    ...empty(),
    household: { id: 'hh-saved', clientReferenceId: ref(REF_SUFFIX.household, 'skip-1'), memberCount: 2 },
    individuals: [{ id: 'ind-a', clientReferenceId: ref('i0', 'skip-1'), name: 'Test Head' }],
  };
  const { writer, calls } = fakeWriter([saved]);
  writer.createHousehold = async () => {
    throw unhandled();
  };

  const receipt = await writeSkip(writer, context, skip, { at: 0 });
  assert.deepEqual(calls, [
    `member ${ref('m0', 'skip-1')} of hh-saved`,
    `beneficiary ${ref('pb0', 'skip-1')}`,
    `task ${ref('pt0', 'skip-1')}`,
  ]);
  assert.equal(receipt.alreadyPresent, false);
});

test('checklist answers ride on the task create, for a dosed child and a refused one', async () => {
  const withChecklist: WriteContext = {
    ...context,
    checklist: (_result, index, dosed) => ({ ec1: `child ${index}`, ...(dosed ? { ACTION3: 'true' } : {}) }),
  };
  const twoChildren: VisitResult = {
    ...result,
    individuals: [...result.individuals, { name: 'Test Child Two', isHead: false, age: 3 }],
    delivery: [
      { individualIndex: 1, product: 'SPAQ 2', status: 'delivered' },
      { individualIndex: 2, product: 'SPAQ 2', status: 'refused' },
    ],
  };
  const { writer, calls, tasks } = fakeWriter([empty()]);
  await writeVisit(writer, withChecklist, capture, twoChildren);
  assert.equal(calls.filter((c) => c.startsWith('task')).length, 2, 'no extra call');
  assert.equal(tasks[0]!.additionalFields?.['ec1'], 'child 1');
  assert.equal(tasks[0]!.additionalFields?.['ACTION3'], 'true');
  assert.equal(tasks[0]!.additionalFields?.['outcome'], 'delivered', "Dastak's own fields stay");
  assert.equal(tasks[1]!.additionalFields?.['ec1'], 'child 2');
  assert.equal(tasks[1]!.additionalFields?.['ACTION3'], undefined, 'no delivery checklist for a refusal');
});

test("a referred child's eligibility answers ride on the referral create, with no task", async () => {
  const withChecklist: WriteContext = {
    ...context,
    checklist: (_result, index, dosed) => (index === 1 ? { ec1: 'YES', ...(dosed ? { ACTION3: 'true' } : {}) } : {}),
  };
  const referred: VisitResult = {
    ...result,
    individuals: [...result.individuals, { name: 'Test Child Two', isHead: false, age: 3 }],
    delivery: [
      { individualIndex: 1, product: 'SPAQ 2', status: 'referred', referralReason: 'child_sick' },
      { individualIndex: 2, product: 'SPAQ 2', status: 'referred', referralReason: 'child_sick' },
    ],
    hcmOutcome: 'referred',
  };
  const { writer, calls, tasks, referrals } = fakeWriter([empty()]);
  await writeVisit(writer, withChecklist, capture, referred);
  assert.equal(tasks.length, 0, 'no task for a referral');
  assert.equal(calls.filter((c) => c.startsWith('referral')).length, 2, 'one create per referral, no extra call');
  assert.deepEqual(referrals[0]!.additionalFields, { ec1: 'YES' }, 'eligibility only, never the delivery checklist');
  assert.equal(referrals[1]!.additionalFields, undefined, 'no answers: no additionalFields at all');
});

// ---------------------------------------------------------------------------
// What is sent together, and what waits (#300)
// ---------------------------------------------------------------------------

/**
 * The same fake, but every create takes a few milliseconds and records when it
 * starts and ends, so what ran side by side can be read off the log.
 */
function slowWriter(lookups: Array<VisitLookup | Error>) {
  const fake = fakeWriter(lookups);
  const events: string[] = [];
  const short = (clientReferenceId: string) => clientReferenceId.split('-').pop() ?? '';
  const slow = <I extends { clientReferenceId: string }, O>(fn: (input: I) => Promise<O>) =>
    async (input: I): Promise<O> => {
      events.push(`start ${short(input.clientReferenceId)}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const out = await fn(input);
      events.push(`end ${short(input.clientReferenceId)}`);
      return out;
    };
  const w = fake.writer;
  w.createIndividual = slow(w.createIndividual.bind(w));
  w.createHousehold = slow(w.createHousehold.bind(w));
  w.addMember = slow(w.addMember.bind(w));
  w.createBeneficiary = slow(w.createBeneficiary.bind(w));
  w.createTask = slow(w.createTask.bind(w));
  w.createReferral = slow(w.createReferral.bind(w));
  return { ...fake, events };
}

/** A made-up household of three adults and two children, one dosed and one refused. */
const family: VisitResult = {
  ...result,
  household: { ...result.household, memberCount: 4 },
  individuals: [
    { name: 'Test Head', isHead: true, age: 34 },
    { name: 'Test Partner', isHead: false, age: 36 },
    { name: 'Test Child', isHead: false, age: 2 },
    { name: 'Test Child Two', isHead: false, age: 3 },
  ],
  delivery: [
    { individualIndex: 3, product: 'SPAQ 2', status: 'refused' },
    { individualIndex: 2, product: 'SPAQ 2', status: 'delivered' },
  ],
};

const at = (events: string[], event: string) => {
  const index = events.indexOf(event);
  assert.ok(index >= 0, `${event} never happened`);
  return index;
};

test('individuals and the household are sent together', async () => {
  const { writer, events } = slowWriter([empty()]);
  await writeVisit(writer, context, capture, family);
  const firstEnd = events.findIndex((e) => e.startsWith('end'));
  for (const ref of ['i0', 'i1', 'i2', 'i3', 'hh']) {
    assert.ok(at(events, `start ${ref}`) < firstEnd, `${ref} waited for another create`);
  }
});

test('the head member goes first, alone; the other members follow together', async () => {
  const { writer, events } = slowWriter([empty()]);
  await writeVisit(writer, context, capture, family);
  // Not before both of its parents are there.
  for (const parent of ['i0', 'i1', 'i2', 'i3', 'hh']) {
    assert.ok(at(events, `end ${parent}`) < at(events, 'start m0'));
  }
  // HCM refuses any other member until the head is stored.
  for (const other of ['m1', 'm2', 'm3']) {
    assert.ok(at(events, 'end m0') < at(events, `start ${other}`), `${other} did not wait for the head`);
  }
  const firstOtherEnd = Math.min(at(events, 'end m1'), at(events, 'end m2'), at(events, 'end m3'));
  for (const other of ['m1', 'm2', 'm3']) {
    assert.ok(at(events, `start ${other}`) < firstOtherEnd, `${other} waited for another member`);
  }
});

test('children are written side by side, each beneficiary before its own task', async () => {
  const { writer, events } = slowWriter([empty()]);
  const receipt = await writeVisit(writer, context, capture, family);
  const lastMember = Math.max(...['m0', 'm1', 'm2', 'm3'].map((m) => at(events, `end ${m}`)));
  assert.ok(lastMember < at(events, 'start pb2'));
  assert.ok(at(events, 'start pb3') < at(events, 'end pb2'), 'the second child waited for the first');
  assert.ok(at(events, 'end pb2') < at(events, 'start pt2'));
  assert.ok(at(events, 'end pb3') < at(events, 'start pt3'));
  // The receipt still lists everyone in `individualIndex` order.
  assert.deepEqual(receipt.children.map((c) => c.individualIndex), [2, 3]);
  assert.deepEqual(
    receipt.members.map((m) => m.clientReferenceId),
    ['m0', 'm1', 'm2', 'm3'].map((m) => ref(m)),
  );
});

test('a failed member still lets the others land, then fails the visit for a resend', async () => {
  const { writer, events } = slowWriter([empty()]);
  const addMember = writer.addMember.bind(writer);
  writer.addMember = async (input) => {
    if (input.clientReferenceId === ref('m1')) {
      throw new HcmError('add household member: HTTP 400 bad', 'add household member', 400);
    }
    return addMember(input);
  };
  await assert.rejects(writeVisit(writer, context, capture, family), /HTTP 400 bad/);
  // Its siblings were not abandoned mid-flight, and no child was written.
  assert.ok(events.includes('end m2') && events.includes('end m3'));
  assert.ok(!events.some((e) => e.includes('pb')));
});

test('a member refused for a head HCM has not stored yet is sent again', async () => {
  const { writer, calls } = fakeWriter([empty()]);
  const addMember = writer.addMember.bind(writer);
  let refusals = 0;
  writer.addMember = async (input) => {
    if (input.clientReferenceId === ref('m1') && refusals === 0) {
      refusals += 1;
      throw new HcmError(
        'add household member: HTTP 400 HOUSEHOLD_DOES_NOT_HAVE_A_HEAD',
        'add household member',
        400,
        'HOUSEHOLD_DOES_NOT_HAVE_A_HEAD',
      );
    }
    return addMember(input);
  };
  const receipt = await writeVisit(writer, context, capture, result);
  assert.equal(refusals, 1);
  assert.deepEqual(receipt.members.map((m) => m.clientReferenceId), [ref('m0'), ref('m1')]);
  assert.ok(calls.includes(`task ${ref('pt1')}`));
});

test('a skip sends its head and household together', async () => {
  const skip: SkipRecord = {
    visitId: 'skip-2',
    lat: 1,
    lng: 2,
    doorwayFrame: '',
    reason: 'closed',
    spokenReason: '',
    headName: 'Test Head',
    hcmOutcome: 'closed',
  };
  const { writer, events } = slowWriter([empty()]);
  await writeSkip(writer, context, skip, { at: 0 });
  assert.ok(at(events, 'start hh') < at(events, 'end i0'));
  assert.ok(at(events, 'end hh') < at(events, 'start m0') && at(events, 'end i0') < at(events, 'start m0'));
});
