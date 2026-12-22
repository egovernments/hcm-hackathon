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
import { boundaryHints, clearBoundaryHints } from '../duplicate/hints';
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

/** Milliseconds alongside the value, for the measurements worth recording. */
async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now();
  return { value: await fn(), ms: Date.now() - started };
}

/**
 * Waits for the slow path's background search to teach us a boundary.
 *
 * It takes about five seconds against tenant kb, which is why the check it
 * feeds exists at all.
 */
async function waitForBoundaryHint(lat: number, lng: number): Promise<string | null> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const [hint] = boundaryHints(lat, lng);
    if (hint) return hint;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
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

  await check('e. an unscoped radius search is too slow for a door', async () => {
    // The measurement the whole fast-path design rests on. Not an assertion
    // about a threshold - just the number, recorded where it can be checked.
    const unscoped = await timed(() => client.searchHouseholdsNear(DOOR.lat, DOOR.lng, 30));
    const scoped = await timed(() =>
      client.searchHouseholdsNear(DOOR.lat, DOOR.lng, 30, BOUNDARY_CODE),
    );
    assert(scoped.ms < unscoped.ms, 'the boundary-scoped search was not faster');
    return (
      `unscoped ${unscoped.ms} ms (${unscoped.value.length} found), ` +
      `scoped to ${BOUNDARY_CODE} ${scoped.ms} ms (${scoped.value.length} found)`
    );
  });

  await check('e. the first door in a new area answers within the budget', async () => {
    // No hint yet, so this takes the slow path and should come back with the
    // honest caveat rather than a confident "clear".
    clearBoundaryHints();
    const { body, ms } = await postDuplicateCheck(DOOR);
    assert(ms < 2000, `took ${ms} ms`);
    assert(body.spoken.length > 0, 'no spoken line');
    return `${ms} ms, status ${body.status} - "${body.spoken}"`;
  });

  await check('e. POST /api/duplicate/check says possible_match, under 2 s', async () => {
    // The slow search above is still running and will teach us the boundary.
    const learned = await waitForBoundaryHint(DOOR.lat, DOOR.lng);
    assert(learned, 'the slow path never produced a boundary hint');

    const { body, ms } = await postDuplicateCheck(DOOR);
    assert(body.status === 'possible_match', `status was "${body.status}"`);
    assert(body.spoken.length > 0, 'no spoken line');
    assert(ms < 2000, `took ${ms} ms`);
    return `${ms} ms (boundary ${learned}) - "${body.spoken}"`;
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
    // An earlier run already settled this: the probe record only exists if a
    // create with no userInfo once succeeded. Re-sending it would come back
    // DUPLICATE_ENTITY from the validator that runs *before* enrichment, which
    // says nothing either way - so look first rather than probe blind.
    const alreadyProven = await client.findIndividualByRef(REFS.probeNoUserInfo);
    if (alreadyProven) {
      noteCreated('individual (q6 probe)', REFS.probeNoUserInfo, alreadyProven.id);
      return `YES - ${alreadyProven.id} was created with no userInfo on an earlier run`;
    }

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

/**
 * Which project types tenant `kb`'s MDMS actually knows about.
 *
 * This matters more than it looks. `BeneficiaryValidator` resolves a project's
 * `beneficiaryType` out of an MDMS-backed map keyed by `projectTypeId`, and
 * dereferences the result with no null check — so a project whose type is
 * missing from MDMS cannot take a beneficiary at all. It fails with an NPE on
 * `ProjectType.getBeneficiaryType()`, not a validation error.
 */
async function mdmsProjectTypeIds(client: LiveHcmClient): Promise<Set<string>> {
  try {
    const res = await client.rawPost<{ mdms?: Array<{ uniqueIdentifier?: string }> }>(
      HCM_PATHS.mdmsSearch,
      {
        MdmsCriteria: {
          tenantId: TENANT(),
          schemaCode: 'HCM-PROJECT-TYPES.projectTypes',
          limit: 500,
        },
      },
      'search MDMS project types',
    );
    return new Set((res.mdms ?? []).map((row) => row.uniqueIdentifier).filter(Boolean) as string[]);
  } catch {
    return new Set();
  }
}

/**
 * A project whose type MDMS does know, for the checks that only need *some*
 * project to answer. Returns null when every project in the tenant is in the
 * same state as the SMC one.
 */
async function findProjectWithKnownType(
  client: LiveHcmClient,
  knownTypeIds: Set<string>,
): Promise<SmcProject | null> {
  const res = await client.rawPost<{ Project?: SmcProject[] }>(
    HCM_PATHS.projectSearch,
    { Projects: [{ tenantId: TENANT(), startDate: 1 }] },
    'search projects for a known type',
    { tenantId: TENANT(), limit: 100, offset: 0 },
  );
  return (
    (res.Project ?? []).find(
      (candidate) => candidate.projectTypeId && knownTypeIds.has(candidate.projectTypeId),
    ) ?? null
  );
}

/** True for the NPE that means "this project's type is not in MDMS". */
function isMissingProjectType(err: unknown): boolean {
  return err instanceof HcmError && err.message.includes('getBeneficiaryType');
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

  const knownTypeIds = await mdmsProjectTypeIds(client);
  const smcTypeInMdms = Boolean(project.projectTypeId && knownTypeIds.has(project.projectTypeId));

  await check('a. the SMC project type is resolvable from MDMS', async () => {
    assert(
      smcTypeInMdms,
      `projectTypeId ${project.projectTypeId} is not in HCM-PROJECT-TYPES.projectTypes ` +
        `for tenant ${TENANT()} (which holds ${knownTypeIds.size}: ${[...knownTypeIds].join(', ')}). ` +
        'Project beneficiaries and tasks on this project are blocked until the organisers add it.',
    );
    return `projectTypeId ${project.projectTypeId} is present in MDMS`;
  });

  // Which record the beneficiary points at is the project type's decision, not
  // the request's: BeneficiaryValidator switches on beneficiaryType.
  const beneficiaryRef = type?.beneficiaryType === 'HOUSEHOLD' ? REFS.household : REFS.head;
  const beneficiaryTargetId =
    type?.beneficiaryType === 'HOUSEHOLD' ? state.householdId : state.headId;

  /**
   * The project the remaining checks run against.
   *
   * Preferably the SMC one. When its type is missing from MDMS, these checks
   * would otherwise report nothing at all about whether Dastak's task payloads
   * are right — so they fall back to a project whose type MDMS does know, and
   * say so in every line they print.
   */
  let target = project;
  let targetRefs = REFS;
  let onSmc = true;

  if (!smcTypeInMdms) {
    const fallback = await findProjectWithKnownType(client, knownTypeIds);
    if (fallback) {
      target = fallback;
      onSmc = false;
      // Separate client references, so the records written against the
      // fallback project are never confused with the SMC ones.
      targetRefs = {
        ...REFS,
        beneficiary: clientRef(VISIT_ID, 'pbx'),
        taskDelivered: clientRef(VISIT_ID, 'ptx'),
        taskRefused: clientRef(VISIT_ID, 'ptrx'),
        taskIneligible: clientRef(VISIT_ID, 'ptix'),
      };
      log(
        `\n(the SMC project cannot take a beneficiary; falling back to ` +
          `"${fallback.name}" ${fallback.projectNumber} for b, c and e)`,
      );
    }
  }

  const where = onSmc ? 'the SMC project' : `the fallback project "${target.name}"`;
  let beneficiaryId: string | undefined;

  await check(`b. a project beneficiary, on ${where}`, async () => {
    assert(beneficiaryTargetId, 'no household or individual to point the beneficiary at');
    try {
      const beneficiary = await client.createBeneficiary({
        clientReferenceId: targetRefs.beneficiary,
        projectId: target.id,
        beneficiaryClientReferenceId: beneficiaryRef,
        beneficiaryId: beneficiaryTargetId,
        dateOfRegistration: Date.now(),
      });
      beneficiaryId = beneficiary.id;
      noteCreated('project beneficiary', beneficiary.clientReferenceId, beneficiary.id);
      return `created ${beneficiary.id}, pointing at ${beneficiaryRef}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('project beneficiary', targetRefs.beneficiary, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      if (isMissingProjectType(err)) {
        throw new Error(
          'BLOCKED - the project type is not in MDMS, so HCM cannot resolve beneficiaryType',
        );
      }
      throw err;
    }
  });

  const productVariantId =
    type?.cycles?.[0]?.deliveries?.[0]?.doseCriteria?.[0]?.ProductVariants?.[0]?.productVariantId ??
    type?.resources?.[0]?.productVariantId;

  await check(`b. a delivered task, on ${where}`, async () => {
    assert(productVariantId, 'the project type names no product variant to deliver');
    assert(beneficiaryId !== undefined || passed('b. a project beneficiary'), 'no beneficiary');
    try {
      const task = await client.createTask({
        clientReferenceId: targetRefs.taskDelivered,
        projectId: target.id,
        projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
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
        noteCreated('project task (delivered)', targetRefs.taskDelivered, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  await check('c. the task status used for a refusal', async () => {
    // BENEFICIARY_REFUSED and ADMINISTRATION_FAILED are both legal, and the
    // reference campaigns disagree about which a doorstep refusal is. Send the
    // semantically correct one and let HCM accept or reject it.
    const refusal: HcmTaskStatus = 'BENEFICIARY_REFUSED';
    try {
      const task = await client.createTask({
        clientReferenceId: targetRefs.taskRefused,
        projectId: target.id,
        projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: refusal,
        actualStartDate: Date.now(),
        // In HCM's no-resource list, so this must carry NO resources.
        resources: [],
        lat: DOOR.lat,
        lng: DOOR.lng,
        boundaryCode: BOUNDARY_CODE,
        additionalFields: { scenario: 'refusal', source: 'dastak-smoke' },
      });
      noteCreated('project task (refusal)', task.clientReferenceId, task.id);
      return `${refusal}, accepted with no resources on ${where} - task ${task.id}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('project task (refusal)', targetRefs.taskRefused, '(already present)');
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
        // Sent even though the model calls it optional: omitting it makes the
        // service NPE on `existingProjects`, so "optional" is true of the model
        // and not of the code behind it.
        projectId: project.id,
      });
      noteCreated('hf referral', referral.clientReferenceId, referral.id);
      return `created ${referral.id}, symptom ${referral.symptom}, on the SMC project`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('hf referral', REFS.referral, '(already present)');
        return 'already present (HCM answered DUPLICATE_ENTITY)';
      }
      throw err;
    }
  });

  await check('e. (5) the sandbox no-resource status list, from HCM itself', async () => {
    // HCM names the whole list in the error it raises when a status NOT in it
    // arrives with empty resources. That beats inferring the list one probe at
    // a time, and it is the sandbox's own configuration rather than the repo's.
    try {
      await client.createTask({
        clientReferenceId: clientRef(VISIT_ID, 'ptlist'),
        projectId: target.id,
        projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: 'ADMINISTRATION_SUCCESS',
        actualStartDate: Date.now(),
        resources: [],
        lat: DOOR.lat,
        lng: DOOR.lng,
      });
      throw new Error('a delivery with no resources was accepted, which it should not be');
    } catch (err) {
      const message = err instanceof HcmError ? err.message : String(err);
      const list = /can not be empty when (.+?)(?: \(HCM echoed|$)/.exec(message)?.[1];
      assert(list, `no list in HCM's reply: ${message}`);
      assert(
        list.includes('INELIGIBLE'),
        `INELIGIBLE is NOT in the sandbox list, so an ineligible task must carry resources: ${list}`,
      );
      return `YES, INELIGIBLE is in it. The full list: ${list}`;
    }
  });

  await check('e. (5) confirmed: INELIGIBLE with resources is rejected', async () => {
    assert(productVariantId, 'no product variant to send');
    try {
      await client.createTask({
        clientReferenceId: clientRef(VISIT_ID, 'ptineg'),
        projectId: target.id,
        projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: 'INELIGIBLE',
        actualStartDate: Date.now(),
        resources: [{ productVariantId, quantity: 0, isDelivered: false }],
        lat: DOOR.lat,
        lng: DOOR.lng,
      });
      throw new Error('INELIGIBLE with resources was ACCEPTED - the config is right after all');
    } catch (err) {
      const code = err instanceof HcmError ? err.code : undefined;
      assert(code === 'TASK_NOT_ALLOWED', `rejected with ${code ?? 'no code'}, not TASK_NOT_ALLOWED`);
      return 'TASK_NOT_ALLOWED - config/tenants/kb.json has ineligible.resources backwards';
    }
  });

  log('\nPHASE B - two traps this sandbox sets');

  await check('Task.address is mandatory in practice, whatever the model says', async () => {
    // No `@NotNull` anywhere on it, but the service dereferences it with no
    // guard. This check exists so that a future sandbox that fixes it tells us.
    try {
      await client.rawPost(
        HCM_PATHS.taskCreate,
        {
          Task: {
            tenantId: TENANT(),
            clientReferenceId: clientRef(VISIT_ID, 'ptnoaddr'),
            projectId: target.id,
            projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
            status: 'BENEFICIARY_REFUSED',
            actualStartDate: Date.now(),
            resources: [],
          },
        },
        'probe: task with no address',
        { tenantId: TENANT() },
        '_create',
      );
      return 'no longer mandatory - a task with no address was accepted';
    } catch (err) {
      const message = err instanceof HcmError ? err.message : String(err);
      assert(
        message.includes('unhandled') || message.includes('NullPointer'),
        `failed for some other reason: ${message}`,
      );
      return 'still mandatory - omitting it is a NullPointerException, not a validation error';
    }
  });

  await check('VISITED is not in the deployed TaskStatus enum', async () => {
    // The trap SUMMARY.md predicted: an unknown status deserialises to null
    // and surfaces as "status must not be null", which says nothing about the
    // status. Worth knowing, because our own type still offers VISITED.
    try {
      await client.createTask({
        clientReferenceId: clientRef(VISIT_ID, 'ptvisit'),
        projectId: target.id,
        projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
        status: 'VISITED',
        actualStartDate: Date.now(),
        resources: [],
        lat: DOOR.lat,
        lng: DOOR.lng,
      });
      return 'VISITED was accepted - the deployed enum does have it';
    } catch (err) {
      const message = err instanceof HcmError ? err.message : String(err);
      assert(message.includes('status'), `failed for some other reason: ${message}`);
      return `rejected as "${message.split('— ').pop()}" - the value never reached the enum`;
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
