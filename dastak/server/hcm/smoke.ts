/**
 * `npm run test:hcm` — the live checks, against the real sandbox.
 *
 * This is not a unit test suite and does not pretend to be one. It is the
 * evidence behind the report: every claim about what tenant `kb` contains and
 * what HCM accepts is something this file does and prints.
 *
 * Three rules it holds itself to, because the sandbox is shared:
 *
 * 1. **Every record it creates is `dastak-` prefixed**, derived from one fixed
 *    visit id, so a tenth run creates no more records than the first.
 * 2. **It finds before it creates.** A record that already exists is reused,
 *    never duplicated and never updated.
 * 3. **It never touches a record it did not create.** Reads are unrestricted;
 *    writes only ever name a `dastak-` client reference.
 *
 * Phase B runs only if an SMC project exists in `kb`. If one does not, it says
 * so and skips, rather than inventing a project id.
 */

import type { AddressInfo } from 'node:net';

import { createApp } from '../index';
import { probeHcm } from '../health';
import { checkDuplicate, effectiveRadiusM } from '../duplicate';
import type { DuplicateCheckResponse } from '../../contracts';
import { loadDotEnv } from './env';
import { HcmError } from './client';
import type { HcmTaskStatus } from './client';
import { distanceMetres } from './geo';
import { hcmPost } from './http';
import { HCM_PATHS, LiveHcmClient, metresToSearchRadiusKm } from './live';
import { clientRef, DASTAK_PREFIX } from './refs';
import { resetHcmClient } from './index';

// ---------------------------------------------------------------------------
// What this suite writes
// ---------------------------------------------------------------------------

/**
 * One fixed visit id for the whole suite, so the records it writes are the
 * same records on every run. Overridable for a genuinely fresh set, which
 * should essentially never be needed — the household budget for this sandbox
 * is five, and this suite uses one.
 */
const VISIT_ID = process.env.DASTAK_SMOKE_VISIT_ID ?? 's1-smoke-0001';

const REFS = {
  household: clientRef(VISIT_ID, 'hh'),
  head: clientRef(VISIT_ID, 'i0'),
  member: clientRef(VISIT_ID, 'm0'),
  beneficiary: clientRef(VISIT_ID, 'pb'),
  taskDelivered: clientRef(VISIT_ID, 'pt'),
  taskRefused: clientRef(VISIT_ID, 'ptr'),
  taskIneligible: clientRef(VISIT_ID, 'pti'),
  referral: clientRef(VISIT_ID, 'r0'),
  /** The open-question 6 probe. Not expected to persist. */
  probeNoUserInfo: clientRef(VISIT_ID, 'q6'),
};

/**
 * The test door: central Bengaluru.
 *
 * Chosen because household `_search` finds nothing within 10 km of it, which
 * is what makes the negative control meaningful — "no match 100 m away" proves
 * the radius works only if there is nothing else there to find.
 */
const DOOR = { lat: 12.9716, lng: 77.5946, accuracyM: 5 };

/** ~100 m due north. 0.0009 degrees of latitude is 100.1 m anywhere on Earth. */
const HUNDRED_METRES_AWAY = { lat: DOOR.lat + 0.0009, lng: DOOR.lng, accuracyM: 5 };

/**
 * A real `Community` boundary in tenant `kb`'s `ADMIN` hierarchy.
 *
 * It has to be real: `HBoundaryValidator` checks `address.locality.code`
 * against the boundary service and fails the whole request if it is unknown.
 * Note this is NOT the boundary the SMC projects carry - those hold codes like
 * `OzQoGbRMhHfim2TlYUK9Lf`, which the boundary service does not know at all.
 */
const BOUNDARY_CODE = 'IN_KA_020_001_002_0005';

/** The SMC campaign's project type. Tenant `kb` has exactly one SMC campaign. */
const SMC_PROJECT_TYPE = 'MR-DN';

const TENANT = (): string => process.env.TENANT ?? 'kb';

// ---------------------------------------------------------------------------
// A very small harness
// ---------------------------------------------------------------------------

type Outcome = 'pass' | 'fail' | 'skip';

const results: Array<{ name: string; outcome: Outcome; detail: string }> = [];
const created: Array<{ what: string; clientReferenceId: string; id: string }> = [];

function log(line = ''): void {
  console.log(line);
}

function record(name: string, outcome: Outcome, detail: string): void {
  results.push({ name, outcome, detail });
  const mark = outcome === 'pass' ? 'PASS' : outcome === 'fail' ? 'FAIL' : 'SKIP';
  log(`  [${mark}] ${name}${detail ? ` - ${detail}` : ''}`);
}

/** Runs a check and turns anything thrown into a `fail`, never a crash. */
async function check(name: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    record(name, 'pass', await fn());
    return true;
  } catch (err) {
    record(name, 'fail', err instanceof Error ? err.message : String(err));
    return false;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function noteCreated(what: string, clientReferenceId: string, id: string): void {
  if (!created.some((row) => row.clientReferenceId === clientReferenceId)) {
    created.push({ what, clientReferenceId, id });
  }
}

function passed(fragment: string): boolean {
  return results.some((r) => r.name.includes(fragment) && r.outcome === 'pass');
}

// ---------------------------------------------------------------------------
// Shapes read back from the sandbox
// ---------------------------------------------------------------------------

interface BoundaryNode {
  code: string;
  boundaryType: string;
  children?: BoundaryNode[];
}

interface ProductVariantWire {
  id?: string;
  sku?: string;
  variation?: string;
}

interface SmcProject {
  id: string;
  name?: string;
  projectNumber?: string;
  projectTypeId?: string;
  additionalDetails?: {
    projectType?: {
      code?: string;
      beneficiaryType?: string;
      validMinAge?: number;
      validMaxAge?: number;
      cycles?: Array<{
        id?: number;
        startDate?: number;
        endDate?: number;
        deliveries?: Array<{
          id?: number;
          deliveryStrategy?: string;
          doseCriteria?: Array<{
            condition?: string;
            ProductVariants?: Array<{ productVariantId?: string; quantity?: number }>;
          }>;
        }>;
      }>;
      resources?: Array<{ productVariantId?: string; isBaseUnitVariant?: boolean }>;
    };
  };
}

// ---------------------------------------------------------------------------
// The real app, on an ephemeral port
// ---------------------------------------------------------------------------

let appServer: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;

async function appBaseUrl(): Promise<string> {
  if (!appServer) {
    appServer = createApp().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => appServer!.once('listening', resolve));
  }
  const address = appServer.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function postDuplicateCheck(
  point: typeof DOOR,
): Promise<{ body: DuplicateCheckResponse; ms: number }> {
  const base = await appBaseUrl();
  const started = Date.now();
  const res = await fetch(`${base}/api/duplicate/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(point),
  });
  const body = (await res.json()) as DuplicateCheckResponse;
  return { body, ms: Date.now() - started };
}

// ---------------------------------------------------------------------------
// Phase A
// ---------------------------------------------------------------------------

interface SmokeState {
  client: LiveHcmClient;
  householdId?: string;
  headId?: string;
}

async function phaseA(state: SmokeState): Promise<void> {
  const { client } = state;

  log('\nPHASE A - auth');

  await check('a. a user token is obtained for tenant kb', async () => {
    const token = await client.getToken();
    assert(token.accessToken, 'no access_token');
    assert(token.userInfo.uuid, 'no user uuid - every write would 500 without it');
    return (
      `${token.userInfo.userName ?? 'user'} / uuid ${token.userInfo.uuid}, ` +
      `tenant ${token.userInfo.tenantId}, ${token.userInfo.roles.length} roles, ` +
      `expires in ${Math.round((token.expiresAt - Date.now()) / 86400000)} days`
    );
  });

  await check('a. a failed login gives a clear error', async () => {
    // A username that cannot exist, not a wrong password: guessing at a
    // password on a shared sandbox risks locking out the real account.
    const broken = new LiveHcmClient({ username: 'dastak-no-such-user' });
    try {
      await broken.getToken();
      throw new Error('a nonexistent user logged in successfully');
    } catch (err) {
      assert(err instanceof HcmError, `threw ${err instanceof Error ? err.name : typeof err}`);
      assert(err.step === 'login', `step was "${err.step}"`);
      const password = process.env.HCM_PASSWORD ?? ' ';
      assert(!err.message.includes(password), 'the error message leaked the password');
      return err.message;
    }
  });

  await check('b. /api/health reports hcm ok only when a token is obtained', async () => {
    const live = await probeHcm(process.env.HCM_URL);
    assert(live.status === 'ok', `with credentials: ${live.status} (${live.detail})`);

    // Same URL, no credentials: must not claim ok just because the host answers.
    const password = process.env.HCM_PASSWORD;
    delete process.env.HCM_PASSWORD;
    resetHcmClient();
    const blind = await probeHcm(process.env.HCM_URL);
    if (password !== undefined) process.env.HCM_PASSWORD = password;
    resetHcmClient();

    assert(blind.status !== 'ok', `without credentials it still said ok: ${blind.detail}`);
    return `with credentials: ok (${live.detail}); without: ${blind.status} (${blind.detail})`;
  });

  log('\nPHASE A - what tenant kb has');

  await check('c. projects', async () => {
    const res = await client.rawPost<{ Project?: unknown[]; TotalCount?: number }>(
      HCM_PATHS.projectSearch,
      // A tenant-only filter is rejected with PROJECT_SEARCH_FIELDS, so this
      // asks for everything that started after the epoch.
      { Projects: [{ tenantId: TENANT(), startDate: 1 }] },
      'search projects',
      { tenantId: TENANT(), limit: 10, offset: 0 },
    );
    assert((res.Project ?? []).length > 0, 'no projects at all in tenant kb');

    const counts: string[] = [];
    for (const type of [SMC_PROJECT_TYPE, 'AZT']) {
      const typed = await client.rawPost<{ TotalCount?: number; Project?: unknown[] }>(
        HCM_PATHS.projectSearch,
        { Projects: [{ tenantId: TENANT(), projectType: type }] },
        `search ${type} projects`,
        { tenantId: TENANT(), limit: 1, offset: 0 },
      );
      const first = (typed.Project ?? [])[0] as Record<string, unknown> | undefined;
      counts.push(`${type}: ${typed.TotalCount ?? 0} ("${(first?.['name'] as string) ?? '-'}")`);
    }
    return counts.join('; ');
  });

  await check('c. boundaries', async () => {
    const res = await client.rawPost<{ TenantBoundary?: Array<{ boundary?: BoundaryNode[] }> }>(
      HCM_PATHS.boundaryRelationships,
      {},
      'search boundary relationships',
      { tenantId: TENANT(), codes: 'IN_KA', includeChildren: true, hierarchyType: 'ADMIN' },
    );
    const tree = res.TenantBoundary?.[0]?.boundary ?? [];
    assert(tree.length > 0, 'the ADMIN hierarchy returned nothing under IN_KA');

    const counts = new Map<string, number>();
    (function walk(nodes: BoundaryNode[]): void {
      for (const node of nodes) {
        counts.set(node.boundaryType, (counts.get(node.boundaryType) ?? 0) + 1);
        walk(node.children ?? []);
      }
    })(tree);
    return [...counts].map(([type, count]) => `${type} ${count}`).join(', ');
  });

  await check('c. product variants', async () => {
    const res = await client.rawPost<{ ProductVariant?: ProductVariantWire[] }>(
      HCM_PATHS.productVariantSearch,
      { ProductVariant: {} },
      'search product variants',
      { tenantId: TENANT(), limit: 100, offset: 0 },
    );
    const variants = res.ProductVariant ?? [];
    assert(variants.length > 0, 'tenant kb has no product variants');
    return variants.map((v) => `${v.id} (${v.sku ?? v.variation ?? '-'})`).join(', ');
  });

  log('\nPHASE A - the test household');

  await check('d. head individual created (or already ours)', async () => {
    const existing = await client.findIndividualByRef(REFS.head);
    const head =
      existing ??
      (await client.createIndividual({
        clientReferenceId: REFS.head,
        name: 'Dastak Testhead',
        gender: 'FEMALE',
        age: 34,
      }));
    state.headId = head.id;
    noteCreated('individual (head)', head.clientReferenceId, head.id);
    return `${existing ? 'reused' : 'created'} ${head.id} (individualId ${head.individualId ?? '-'})`;
  });

  await check('d. household created with lat/lng (or already ours)', async () => {
    const existing = await client.findHouseholdByRef(REFS.household);
    const household =
      existing ??
      (await client.createHousehold({
        clientReferenceId: REFS.household,
        memberCount: 4,
        lat: DOOR.lat,
        lng: DOOR.lng,
        accuracyM: DOOR.accuracyM,
        boundaryCode: BOUNDARY_CODE,
        landmark: 'Dastak smoke test',
      }));
    state.householdId = household.id;
    noteCreated('household', household.clientReferenceId, household.id);
    return `${existing ? 'reused' : 'created'} ${household.id} at ${household.lat}, ${household.lng}`;
  });

  await check('d. the individual is linked as head of household', async () => {
    assert(state.householdId && state.headId, 'household or head missing');
    try {
      const member = await client.addMember({
        clientReferenceId: REFS.member,
        householdClientReferenceId: REFS.household,
        householdId: state.householdId,
        individualClientReferenceId: REFS.head,
        individualId: state.headId,
        isHeadOfHousehold: true,
      });
      noteCreated('household member', member.clientReferenceId, member.id);
      return `created ${member.id}, isHeadOfHousehold ${member.isHeadOfHousehold}`;
    } catch (err) {
      // On a re-run the member is already there. HCM reports that as
      // DUPLICATE_ENTITY, which is the right answer, not a failure.
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('household member', REFS.member, '(already present)');
        return 'already linked (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  await check('d. the household is found again through household _search', async () => {
    const found = await client.findHouseholdByRef(REFS.household);
    assert(found, `_search by clientReferenceId ${REFS.household} found nothing`);
    assert(
      found.id === state.householdId,
      `_search returned ${found.id}, expected ${state.householdId}`,
    );
    return `found ${found.id}, ${found.memberCount} members, boundary ${found.boundaryCode ?? '-'}`;
  });

  log('\nPHASE A - M5, the duplicate check');

  await check('e. metres are converted to kilometres for searchRadius', async () => {
    assert(metresToSearchRadiusKm(30) === 0.03, `30 m became ${metresToSearchRadiusKm(30)}`);
    assert(metresToSearchRadiusKm(100) === 0.1, `100 m became ${metresToSearchRadiusKm(100)}`);
    assert(metresToSearchRadiusKm(1000) === 1, `1000 m became ${metresToSearchRadiusKm(1000)}`);
    return '30 m -> 0.03, 100 m -> 0.1, 1000 m -> 1 (HCM searchRadius is kilometres)';
  });

  await check('e. searching at the test household finds it', async () => {
    const near = await client.searchHouseholdsNear(DOOR.lat, DOOR.lng, 30);
    const mine = near.find((h) => h.clientReferenceId === REFS.household);
    assert(mine, `a 30 m search at the door returned ${near.length} households, none of them ours`);
    return `found ${mine.id} at ${Math.round(mine.distanceM ?? 0)} m (${near.length} within 30 m)`;
  });

  await check('e. searching about 100 m away does not', async () => {
    const gap = distanceMetres(
      DOOR.lat,
      DOOR.lng,
      HUNDRED_METRES_AWAY.lat,
      HUNDRED_METRES_AWAY.lng,
    );
    const near = await client.searchHouseholdsNear(
      HUNDRED_METRES_AWAY.lat,
      HUNDRED_METRES_AWAY.lng,
      30,
    );
    const mine = near.find((h) => h.clientReferenceId === REFS.household);
    assert(!mine, `a 30 m search ${Math.round(gap)} m away still found our household`);
    return `${Math.round(gap)} m away: ${near.length} households within 30 m, ours not among them`;
  });

  await check('e. POST /api/duplicate/check says possible_match, under 2 s', async () => {
    const { body, ms } = await postDuplicateCheck(DOOR);
    assert(body.status === 'possible_match', `status was "${body.status}"`);
    assert(body.spoken.length > 0, 'no spoken line');
    assert(ms < 2000, `took ${ms} ms`);
    return `${ms} ms - "${body.spoken}"`;
  });

  await check('e. POST /api/duplicate/check says clear 100 m away, under 2 s', async () => {
    const { body, ms } = await postDuplicateCheck(HUNDRED_METRES_AWAY);
    assert(body.status === 'clear', `status was "${body.status}"`);
    assert(ms < 2000, `took ${ms} ms`);
    return `${ms} ms - "${body.spoken}"`;
  });

  await check('e. GPS accuracy widens the radius but is capped', async () => {
    assert(effectiveRadiusM(30, 0) === 30, 'a perfect fix should not widen the radius');
    assert(effectiveRadiusM(30, 10) === 40, '10 m of error should widen 30 to 40');
    assert(effectiveRadiusM(30, 500) === 60, 'a terrible fix should still cap at double');
    return '30 m radius: 0 m error -> 30, 10 m -> 40, 500 m -> 60 (capped at 2x)';
  });

  await check('e. the check fails open when HCM cannot answer', async () => {
    // The one behaviour that matters most at a door: a broken dependency must
    // never stall the worker. A zero-millisecond budget stands in for a slow
    // or unreachable HCM.
    const answer = await checkDuplicate(DOOR, { client, budgetMs: 0 });
    assert(answer.status === 'clear', `status was "${answer.status}"`);
    assert(answer.spoken.length > 0, 'no spoken line');
    return `"${answer.spoken}"`;
  });

  log('\nPHASE A - open questions');

  await check('f. (6) does the gateway fill RequestInfo.userInfo from the token?', async () => {
    const token = await client.getToken();
    const ts = Date.now();
    try {
      await hcmPost<unknown>(
        HCM_PATHS.individualCreate,
        {
          // Everything the envelope normally carries, except userInfo.
          RequestInfo: {
            apiId: 'dastak',
            ver: '.01',
            ts,
            action: '_create',
            did: '1',
            key: '1',
            msgId: `${ts}|en_IN`,
            authToken: token.accessToken,
          },
          Individual: {
            tenantId: TENANT(),
            clientReferenceId: REFS.probeNoUserInfo,
            name: { givenName: 'Dastak Q6 Probe' },
          },
        },
        'probe: create individual without userInfo',
        { params: { tenantId: TENANT() } },
      );
      noteCreated('individual (q6 probe)', REFS.probeNoUserInfo, '(created)');
      return 'YES - the create succeeded with no userInfo, so the gateway supplies it';
    } catch (err) {
      const why =
        err instanceof HcmError ? `HTTP ${err.httpStatus ?? '?'} ${err.code ?? ''}`.trim() : '';
      return `NO - the create failed without userInfo (${why}). Dastak must always send it`;
    }
  });

  await check('f. (7) can this user create households, individuals and members?', async () => {
    const token = await client.getToken();
    const roles = token.userInfo.roles.map((role) => role.code).filter(Boolean);
    const household = passed('household created');
    const individual = passed('head individual created');
    const member = passed('linked as head of household');
    assert(
      household && individual && member,
      `household ${household}, individual ${individual}, member ${member}`,
    );
    return `yes, as ${token.userInfo.userName} with ${roles.length} roles: ${roles.join(', ')}`;
  });
}

// ---------------------------------------------------------------------------
// Phase B
// ---------------------------------------------------------------------------

/** The SMC project, or null if the organisers have not configured one yet. */
async function findSmcProject(client: LiveHcmClient): Promise<SmcProject | null> {
  try {
    const res = await client.rawPost<{ Project?: SmcProject[]; TotalCount?: number }>(
      HCM_PATHS.projectSearch,
      { Projects: [{ tenantId: TENANT(), projectType: SMC_PROJECT_TYPE }] },
      'search SMC projects',
      { tenantId: TENANT(), limit: 1, offset: 0 },
    );
    return (res.Project ?? [])[0] ?? null;
  } catch {
    return null;
  }
}

async function phaseB(state: SmokeState, project: SmcProject): Promise<void> {
  const { client } = state;
  const type = project.additionalDetails?.projectType;

  log('\nPHASE B - the SMC project');

  await check('a. beneficiaryType and delivery rules', async () => {
    assert(type, 'the project carries no additionalDetails.projectType');
    assert(type.beneficiaryType, 'no beneficiaryType on the project type');
    const cycles = type.cycles ?? [];
    const conditions = cycles.flatMap((cycle) =>
      (cycle.deliveries ?? []).flatMap((delivery) =>
        (delivery.doseCriteria ?? []).map((dose) => dose.condition ?? '(no condition)'),
      ),
    );
    const strategies = cycles.flatMap((cycle) =>
      (cycle.deliveries ?? []).map((delivery) => delivery.deliveryStrategy ?? '-'),
    );
    return (
      `beneficiaryType ${type.beneficiaryType}; ages ${type.validMinAge}-${type.validMaxAge} months; ` +
      `${cycles.length} cycles x ${(cycles[0]?.deliveries ?? []).length} deliveries ` +
      `(${[...new Set(strategies)].join('/')}); dose conditions: ${[...new Set(conditions)].join(' | ')}`
    );
  });

  // Which record the beneficiary points at is the project type's decision, not
  // the request's: BeneficiaryValidator switches on beneficiaryType.
  const beneficiaryRef = type?.beneficiaryType === 'HOUSEHOLD' ? REFS.household : REFS.head;
  const beneficiaryTargetId =
    type?.beneficiaryType === 'HOUSEHOLD' ? state.householdId : state.headId;

  let beneficiaryId: string | undefined;

  await check('b. a project beneficiary for the test household', async () => {
    assert(beneficiaryTargetId, 'no household or individual to point the beneficiary at');
    try {
      const beneficiary = await client.createBeneficiary({
        clientReferenceId: REFS.beneficiary,
        projectId: project.id,
        beneficiaryClientReferenceId: beneficiaryRef,
        beneficiaryId: beneficiaryTargetId,
        dateOfRegistration: Date.now(),
      });
      beneficiaryId = beneficiary.id;
      noteCreated('project beneficiary', beneficiary.clientReferenceId, beneficiary.id);
      return `created ${beneficiary.id}, pointing at ${beneficiaryRef} (${type?.beneficiaryType})`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('project beneficiary', REFS.beneficiary, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  const productVariantId =
    type?.cycles?.[0]?.deliveries?.[0]?.doseCriteria?.[0]?.ProductVariants?.[0]?.productVariantId ??
    type?.resources?.[0]?.productVariantId;

  await check('b. a delivered task for the test household', async () => {
    assert(productVariantId, 'the project type names no product variant to deliver');
    try {
      const task = await client.createTask({
        clientReferenceId: REFS.taskDelivered,
        projectId: project.id,
        projectBeneficiaryClientReferenceId: REFS.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: 'ADMINISTRATION_SUCCESS',
        actualStartDate: Date.now(),
        actualEndDate: Date.now(),
        resources: [{ productVariantId, quantity: 1, isDelivered: true }],
        lat: DOOR.lat,
        lng: DOOR.lng,
        boundaryCode: BOUNDARY_CODE,
        additionalFields: { scenario: 'normal_delivery', source: 'dastak-smoke' },
      });
      noteCreated('project task (delivered)', task.clientReferenceId, task.id);
      return `created ${task.id}, status ${task.status}, 1 x ${productVariantId}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('project task (delivered)', REFS.taskDelivered, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  await check('c. the task status this project uses for a refusal', async () => {
    // BENEFICIARY_REFUSED and ADMINISTRATION_FAILED are both legal, and the
    // reference campaigns disagree about which a doorstep refusal is. Send the
    // semantically correct one and let HCM accept or reject it.
    const refusal: HcmTaskStatus = 'BENEFICIARY_REFUSED';
    try {
      const task = await client.createTask({
        clientReferenceId: REFS.taskRefused,
        projectId: project.id,
        projectBeneficiaryClientReferenceId: REFS.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: refusal,
        actualStartDate: Date.now(),
        // In HCM's no-resource list, so this must carry NO resources.
        resources: [],
        additionalFields: { scenario: 'refusal', source: 'dastak-smoke' },
      });
      noteCreated('project task (refusal)', task.clientReferenceId, task.id);
      return `${refusal}, accepted with no resources - task ${task.id}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('project task (refusal)', REFS.taskRefused, '(already present)');
        return `${refusal} already recorded (DUPLICATE_ENTITY)`;
      }
      throw err;
    }
  });

  await check('d. a referral for the test individual', async () => {
    assert(state.headId, 'no individual to refer');
    try {
      const referral = await client.createReferral({
        clientReferenceId: REFS.referral,
        symptom: 'FEVER',
        beneficiaryId: state.headId,
      });
      noteCreated('hf referral', referral.clientReferenceId, referral.id);
      return `created ${referral.id}, symptom ${referral.symptom}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('hf referral', REFS.referral, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  await check('e. (5) is INELIGIBLE in the no-resource status list?', async () => {
    // The question has one empirical answer: send INELIGIBLE with NO resources.
    // If the sandbox patched it into the no-resource list, that is accepted. If
    // it did not, PtIsResouceEmptyValidator rejects with TASK_NOT_ALLOWED,
    // which means an ineligible task must carry resources after all.
    try {
      const task = await client.createTask({
        clientReferenceId: REFS.taskIneligible,
        projectId: project.id,
        projectBeneficiaryClientReferenceId: REFS.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: 'INELIGIBLE',
        actualStartDate: Date.now(),
        resources: [],
        additionalFields: { scenario: 'ineligible-probe', source: 'dastak-smoke' },
      });
      noteCreated('project task (ineligible probe)', task.clientReferenceId, task.id);
      return 'YES - INELIGIBLE with no resources was accepted, so the sandbox list includes it';
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        return 'already probed on an earlier run (DUPLICATE_ENTITY) - see the report';
      }
      const why = err instanceof HcmError ? `${err.code ?? ''} ${err.message}`.trim() : String(err);
      return `NO - INELIGIBLE with no resources was rejected (${why}), so it must carry resources`;
    }
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  loadDotEnv();

  log('dastak - live HCM checks');
  log(`tenant: ${TENANT()}   visit id: ${VISIT_ID}`);
  log(`every record written is prefixed "${DASTAK_PREFIX}"`);

  if (!process.env.HCM_URL || !process.env.HCM_USERNAME || !process.env.HCM_PASSWORD) {
    log('\nHCM_URL, HCM_USERNAME and HCM_PASSWORD must be set (dastak/.env). Nothing was run.');
    process.exitCode = 1;
    return;
  }

  const state: SmokeState = { client: new LiveHcmClient() };
  await phaseA(state);

  const project = await findSmcProject(state.client);
  if (!project) {
    log('\nPHASE B - SKIPPED');
    record('phase B', 'skip', `no ${SMC_PROJECT_TYPE} (SMC) project found in tenant ${TENANT()}`);
  } else {
    log(`\n(SMC project: "${project.name}" ${project.projectNumber} - ${project.id})`);
    await phaseB(state, project);
  }

  log('\nrecords this run touched, by clientReferenceId:');
  if (!created.length) log('  (none)');
  for (const row of created) log(`  ${row.clientReferenceId}  ${row.what}  ${row.id}`);

  const pass = results.filter((r) => r.outcome === 'pass').length;
  const fail = results.filter((r) => r.outcome === 'fail').length;
  const skip = results.filter((r) => r.outcome === 'skip').length;
  log(`\n${pass} passed, ${fail} failed, ${skip} skipped`);

  appServer?.close();
  if (fail) process.exitCode = 1;
}

main().catch((err) => {
  console.error('smoke run failed:', err instanceof Error ? err.message : err);
  appServer?.close();
  process.exitCode = 1;
});
