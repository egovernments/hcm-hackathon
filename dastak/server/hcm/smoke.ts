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

import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { createApp } from '../index';
import { probeDatabase, probeHcm } from '../health';
import { pgConfigFor } from '../db/pgConfig';
import { checkDuplicate, duplicateLines, effectiveRadiusM } from '../duplicate';
import { boundaryHints, clearBoundaryHints } from '../duplicate/hints';
import { tenantBoundaryCode } from './boundary';
import {
  getVisit,
  saveVisit,
  visitRecord,
  visitStoreError,
  visitStorePath,
  type RecordedDoor,
} from '../db/visits';
import type {
  DeliveryLine,
  DuplicateCheckResponse,
  HcmOutcome,
  ReferralReason,
  SkipRecord,
  VisitCapture,
  VisitResult,
} from '../../contracts';
import { currentTenantId, loadTenantConfig, type TenantConfig } from '../../config';
import { loadDotEnv } from './env';
import { HcmError } from './client';
import type { HcmClient, HcmTaskStatus, NearbyHousehold, VisitReceipt } from './client';
import { distanceMetres } from './geo';
import { hcmPost } from './http';
import { dateOfBirthFromAge, HCM_PATHS, LiveHcmClient, metresToSearchRadiusKm } from './live';
import { clientRef, DASTAK_PREFIX, REF_SUFFIX } from './refs';
import { symptomForReason, TASK_STATUS_BY_LINE } from './write';
import { FixtureHcmClient } from './fixture';
import { getHcmClient, resetHcmClient } from './index';
import { analyseLogDetail, spokenLines } from '../brain';
import { analyseVisitWithModel } from '../brain/analyse';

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
  /** The age-band edge: a child of exactly 11 months (H14 in the scripts). */
  eleven: clientRef(VISIT_ID, 'i11m'),
  elevenBeneficiary: clientRef(VISIT_ID, 'pb11m'),
  elevenTask: clientRef(VISIT_ID, 'pt11m'),
  elevenWrongBand: clientRef(VISIT_ID, 'ptband'),
};

/**
 * The test door: central Bengaluru.
 *
 * Chosen because household `_search` finds nothing within 10 km of it, which
 * is what makes the negative control meaningful — "no match 100 m away" proves
 * the radius works only if there is nothing else there to find.
 */
const DOOR = { lat: 12.9716, lng: 77.5946, accuracyM: 5 };

/**
 * The offline duplicate checks test HCM's path alone, so Dastak's own record,
 * which the check also reads (#300), is held empty here: on a laptop it holds
 * every visit earlier runs filed at DOOR.
 */
const hcmOnly = async (): Promise<RecordedDoor[]> => [];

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
const BOUNDARY_CODE = (): string => smokeConfig().boundaryCode;

/** The SMC campaign's project type. Shared with the older `SMCKarnataka`. */
const SMC_PROJECT_TYPE = (): string => smokeConfig().smcProjectType;

/** The smoke's own values, from the tenant file's `smoke` block. */
function smokeConfig(): { boundaryCode: string; smcProjectType: string } {
  const smoke = (loadTenantConfig() as TenantConfig & {
    smoke?: { boundaryCode?: string; smcProjectType?: string };
  }).smoke;
  if (!smoke?.boundaryCode || !smoke.smcProjectType) {
    throw new Error('tenant config has no smoke.boundaryCode and smoke.smcProjectType');
  }
  return { boundaryCode: smoke.boundaryCode, smcProjectType: smoke.smcProjectType };
}

/** The campaign this build is pointed at, created by the organisers on 22 Dec. */
const CAMPAIGN_NAME = 'Dastak_Dec_2026';

const TENANT = (): string => currentTenantId();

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
  parent?: string | null;
  referenceID?: string;
  isTaskEnabled?: boolean;
  address?: { boundary?: string; boundaryType?: string };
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
            ProductVariants?: Array<{ name?: string; productVariantId?: string; quantity?: number }>;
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
// Offline checks - no sandbox needed, so they run even with no credentials
// ---------------------------------------------------------------------------

async function phaseOffline(): Promise<void> {
  log('\nOFFLINE');

  await check('the database connection is encrypted and unverified', async () => {
    const { Client } = await import('pg');
    const url = 'postgres://user:pw@db.example:5432/hack';
    for (const query of ['', '?sslmode=require', '?sslmode=prefer', '?sslmode=verify-full']) {
      // What pg will actually use, after it has parsed the connection string.
      const { ssl } = new Client(pgConfigFor(url + query)) as unknown as {
        ssl: false | { rejectUnauthorized?: boolean };
      };
      assert(ssl && ssl.rejectUnauthorized === false, `"${query}" still verifies the certificate`);
    }
    assert(pgConfigFor(`${url}?sslmode=disable`).ssl === false, 'sslmode=disable asked for TLS');

    const report = await probeDatabase(process.env.DATABASE_URL);
    return `any sslmode -> TLS, unverified; DATABASE_URL here: ${report.status} (${report.detail})`;
  });

  await check('/api/health says nothing but statuses', async () => {
    // Unreachable on purpose, so each probe has a host and a user to leak.
    const fake = {
      HCM_URL: 'http://secret-hcm.invalid',
      HCM_USERNAME: 'secret-user',
      HCM_PASSWORD: 'secret-password',
      DATABASE_URL: 'postgres://secret-user:secret-password@127.0.0.1:1/secret-db',
      DASTAK_HCM_CLIENT: '',
    };
    const saved = Object.keys(fake).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, fake);
    resetHcmClient();
    try {
      const res = await fetch(`${await appBaseUrl()}/api/health`);
      const text = await res.text();
      const { dependencies } = JSON.parse(text) as {
        dependencies: Record<string, Record<string, string>>;
      };
      for (const [name, report] of Object.entries(dependencies)) {
        assert(Object.keys(report).join() === 'status', `${name} has ${Object.keys(report).join()}`);
      }
      assert(!/secret|127\.0\.0\.1|sqlite/.test(text), 'the response names a host, user or path');
      assert(dependencies['hcm']?.['status'] === 'unreachable', 'hcm not reported unreachable');
      assert(dependencies['database']?.['status'] === 'unreachable', 'database not unreachable');
      return Object.entries(dependencies)
        .map(([name, report]) => `${name} ${report['status']}`)
        .join(', ');
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetHcmClient();
    }
  });

  await check('a failed HCM write tells the phone nothing about HCM', async () => {
    const forced = process.env.DASTAK_HCM_CLIENT;
    process.env.DASTAK_HCM_CLIENT = 'fixture';
    resetHcmClient();
    const client = getHcmClient();
    let failure: HcmError;
    client.writeVisit = client.writeSkip = async () => {
      throw failure;
    };
    const logged: string[] = [];
    const realError = console.error;
    console.error = (...parts: unknown[]) => void logged.push(parts.join(' '));

    const at = { lat: DOOR.lat, lng: DOOR.lng };
    const calls = {
      confirm: {
        capture: { visitId: 'dastak-test-502', transcript: 'test door' },
        result: {
          household: { memberCount: 1, ...at },
          individuals: [{ name: 'Testhead', isHead: true, age: 34 }],
          delivery: [],
          gaps: [],
          allClear: true,
        },
      },
      skip: { visitId: 'dastak-test-502s', reason: 'closed', ...at },
    };
    // What must never reach the log or the phone: HCM's own error text, the
    // HCM username (a fake one planted in the error, and the real one if set),
    // and anything from the request body (the name and the transcript above).
    const username = 'secret-user-dastak';
    // Each with a fixed label: a failure message names the label, never the value.
    const never: Array<[label: string, value: string]> = [
      ['HCM error text', 'secret'],
      ['the planted username', username],
      ['the request name', 'Testhead'],
      ['the transcript', 'test door'],
      ['an HTTP line', 'HTTP'],
    ];
    if (process.env.HCM_USERNAME) never.push(['HCM_USERNAME', process.env.HCM_USERNAME]);
    const failures = [
      {
        error: new HcmError(
          `create household: HTTP 400 VALIDATION_ERROR — secret-body-text for user ${username}`,
          'create household',
          400,
          'VALIDATION_ERROR',
        ),
        log: 'step=create household status=400 code=VALIDATION_ERROR',
      },
      {
        error: new HcmError(`create household: secret-host timed out (user ${username})`, 'create household'),
        log: 'step=create household status=none code=TIMEOUT',
      },
    ];

    try {
      for (const [route, body] of Object.entries(calls)) {
        for (const { error, log: wanted } of failures) {
          failure = error;
          logged.length = 0;
          const res = await fetch(`${await appBaseUrl()}/api/visit/${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          });
          const text = await res.text();
          const answer = JSON.parse(text) as Record<string, unknown>;
          assert(res.status === 502, `${route}: HTTP ${res.status}`);
          assert(answer['spoken'] === "Couldn't save to HCM. Trying again.", `${route}: ${text}`);
          assert(Object.keys(answer).join() === 'visitId,error,spoken', `${route}: ${text}`);
          assert(!/secret|HTTP|household/.test(text), `${route} leaked detail: ${text}`);
          const log = logged.join('\n');
          assert(log.includes(wanted), `${route}: the log lost the step, status and code (wanted "${wanted}")`);
          for (const [label, value] of never) assert(!log.includes(value), `${route}: the log holds ${label}`);
        }
      }
      return 'confirm and skip answer 502 with the spoken line only; the log has step, status and code, and no HCM text, username or request body';
    } finally {
      console.error = realError;
      if (forced === undefined) delete process.env.DASTAK_HCM_CLIENT;
      else process.env.DASTAK_HCM_CLIENT = forced;
      resetHcmClient();
    }
  });

  await check('a failed analyse says one line and logs no error text', async () => {
    // An empty key makes the real brain throw before any model call.
    const key = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = '';
    const logged: string[] = [];
    const realError = console.error;
    console.error = (...parts: unknown[]) => void logged.push(parts.join(' '));
    try {
      const res = await fetch(`${await appBaseUrl()}/api/visit/analyse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visitId: 'dastak-test-analyse', transcript: 'secret-transcript' }),
      });
      const text = await res.text();
      const answer = JSON.parse(text) as Record<string, unknown>;
      assert(res.status === 502, `HTTP ${res.status}`);
      assert(answer['spoken'] === spokenLines().visit.analyseFailed.spoken, text);
      assert(Object.keys(answer).join() === 'visitId,error,spoken', text);
      assert(!/ANTHROPIC|API|secret/.test(text), `leaked detail: ${text}`);
      assert(logged.join().includes('status=none code=MISSING_API_KEY'), logged.join());
      assert(!/is not set|secret/.test(logged.join()), 'the log quotes the error message');

      const api = Object.assign(new Error('secret-reply-text'), { status: 401, code: 'bad_key' });
      assert(analyseLogDetail(api) === 'analyse: status=401 code=bad_key', analyseLogDetail(api));
      return `502 with the spoken line only; log: ${logged.join().split(': ').slice(1).join(': ')}`;
    } finally {
      console.error = realError;
      if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = key;
    }
  });

  await check('a failed AI call is logged by status and code only', async () => {
    const logged: string[] = [];
    const realError = console.error;
    console.error = (...parts: unknown[]) => void logged.push(parts.join(' '));
    try {
      const at = { lat: DOOR.lat, lng: DOOR.lng, accuracyM: 5 };
      const result = await analyseVisitWithModel(
        {
          visitId: 'dastak-test-ai',
          workerId: '',
          startedAt: '',
          endedAt: '',
          gps: at,
          doorwayFrame: '',
          frames: [],
          transcript: 'secret-transcript',
          round: 1,
        },
        undefined,
        async () => {
          throw Object.assign(new Error('secret-reply-text'), {
            status: 401,
            type: 'authentication_error',
          });
        },
      );
      assert(!result.allClear, 'a failed call came back all clear');
      assert(logged.length === 2, `${logged.length} log lines for two attempts`);
      assert(
        logged.every((line) => line.endsWith('analyse: status=401 code=authentication_error')),
        logged.join(' / '),
      );
      assert(!/secret/.test(logged.join()), 'the log quotes the transcript or the error');
      return 'two attempts, two lines: analyse: status=401 code=authentication_error';
    } finally {
      console.error = realError;
    }
  });

  await check('confirm refuses a visit with a blocking gap open, and writes nothing', async () => {
    // The fixture client with a counting spy: a regression fails here without
    // putting a half-understood household into the shared sandbox.
    const forced = process.env.DASTAK_HCM_CLIENT;
    process.env.DASTAK_HCM_CLIENT = 'fixture';
    resetHcmClient();
    const client = getHcmClient();
    const write = client.writeVisit.bind(client);
    let writes = 0;
    client.writeVisit = (capture, result) => {
      writes += 1;
      return write(capture, result);
    };

    const gap = (type: 'mandatory_field' | 'sop', spoken: string) => ({
      type,
      blocking: true,
      priority: 1 as const,
      spoken,
    });
    const visit = (childAge: number | undefined, over: Partial<VisitResult> = {}): VisitResult => ({
      household: {
        headName: 'Testhead',
        memberCount: 2,
        landmark: '',
        boundaryCode: '',
        lat: DOOR.lat,
        lng: DOOR.lng,
      },
      individuals: [
        { name: 'Testhead', isHead: true, age: 34 },
        { name: 'Testchild', isHead: false, ...(childAge !== undefined ? { age: childAge } : {}) },
      ],
      scenario: { id: 'normal_delivery', confidence: 1 },
      sop: [],
      delivery: [{ individualIndex: 1, product: 'SPAQ 2', status: 'delivered' }],
      // Fever answered: confirm refuses a dose for a child it was never asked about.
      eligibility: [{ individualIndex: 1, sick: false, fever: false, spaqRecently: false }],
      gaps: [],
      hcmOutcome: 'delivered',
      allClear: true,
      summarySpoken: '',
      ...over,
    });
    const confirm = async (visitId: string, result: VisitResult) => {
      const res = await fetch(`${await appBaseUrl()}/api/visit/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ capture: { visitId, transcript: 'test door' }, result }),
      });
      return { status: res.status, body: (await res.json()) as { error?: string; spoken?: string } };
    };

    // Fresh ids, so a row an earlier run left in the local store cannot count.
    const run = Date.now();
    const ask = 'How old is the child, in months?';
    const refused: Array<[string, VisitResult]> = [
      ['no age, gap raised', visit(undefined, { allClear: false, gaps: [gap('mandatory_field', ask)] })],
      ['no age, gap missed by the brain', visit(undefined)],
      ['blocking SOP gap', visit(2, { allClear: false, gaps: [gap('sop', 'Ask about fever.')] })],
      ['allClear false', visit(2, { allClear: false })],
    ];

    try {
      for (const [index, [what, result]] of refused.entries()) {
        const visitId = `dastak-test-${run}-${index}`;
        const { status, body } = await confirm(visitId, result);
        assert(status === 422, `${what}: HTTP ${status}, expected 422`);
        assert(body.error && body.spoken, `${what}: the refusal does not say why`);
        assert(writes === 0, `${what}: writeVisit was called`);
        assert(!(await getVisit(visitId)), `${what}: Dastak's own record was written`);
      }

      const { status } = await confirm('dastak-test-clear', visit(2));
      assert(status === 200 && writes === 1, `a clear visit: HTTP ${status}, ${writes} writes`);
      return `${refused.length} blocked visits answered 422 with 0 writes; a clear one was filed`;
    } finally {
      if (forced === undefined) delete process.env.DASTAK_HCM_CLIENT;
      else process.env.DASTAK_HCM_CLIENT = forced;
      resetHcmClient();
    }
  });

  /** Records which boundaries were searched; `unscopedMs` delays the bare radius search. */
  const stubSearch = (
    answer: (boundaryCode: string | undefined) => NearbyHousehold[],
    unscopedMs = 0,
  ) => {
    const searched: Array<string | undefined> = [];
    const client = {
      searchHouseholdsNear: async (_lat: number, _lng: number, _r: number, code?: string) => {
        searched.push(code);
        if (!code) await new Promise((resolve) => setTimeout(resolve, unscopedMs));
        return answer(code);
      },
    } as unknown as HcmClient;
    return { client, searched };
  };
  const elsewhere = { id: 'stub-1', boundaryCode: 'STUB_OTHER', distanceM: 1 };

  await check('a slow unscoped search never delays the answer, and still teaches', async () => {
    clearBoundaryHints();
    const home = tenantBoundaryCode();
    assert(home, 'no boundaryCode in the tenant config');
    const { client, searched } = stubSearch(
      (code) => (code === home ? [] : [elsewhere]),
      150,
    );
    const first = await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly, budgetMs: 50 });
    assert(first.spoken === duplicateLines().clear, `first answer: "${first.spoken}"`);
    assert(searched.includes(home), 'the tenant boundary was not searched');
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert(
      boundaryHints(DOOR.lat, DOOR.lng).includes('STUB_OTHER'),
      'the search that finished after the budget taught nothing',
    );
    searched.length = 0;
    await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly, budgetMs: 50 });
    assert(
      searched.includes(home) && searched.includes('STUB_OTHER'),
      `the next check searched ${searched.join(', ')}`,
    );
    clearBoundaryHints();
    return 'tenant boundary searched every time; the late result added STUB_OTHER';
  });

  await check('only one unscoped search runs at a time', async () => {
    clearBoundaryHints();
    const { client, searched } = stubSearch(() => [], 150);
    const scans = () => searched.filter((code) => !code).length;
    await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly });
    await checkDuplicate(HUNDRED_METRES_AWAY, { client, recordedDoors: hcmOnly });
    assert(scans() === 1, `two quick checks started ${scans()} unscoped searches`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly });
    assert(scans() === 2, 'no new unscoped search after the first one finished');
    await new Promise((resolve) => setTimeout(resolve, 250));
    return 'a second check while one was running started none';
  });

  await check('a failed boundary search is not reported as clear', async () => {
    clearBoundaryHints();
    const { client } = stubSearch(() => {
      throw new Error('stub');
    });
    const answer = await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly });
    assert(answer.spoken !== duplicateLines().clear, 'a failed search was spoken as clear');
    return `"${answer.spoken}"`;
  });

  await check('a visit or skip with no boundary is filed under the tenant boundary', async () => {
    const fixture = new FixtureHcmClient();
    const at = { lat: DOOR.lat, lng: DOOR.lng };
    const skip = await fixture.writeSkip({
      visitId: 'dastak-test-boundary',
      ...at,
      doorwayFrame: '',
      reason: 'closed',
      spokenReason: '',
      headName: 'Testhead',
      hcmOutcome: 'closed',
    });
    assert(
      skip.household?.boundaryCode === tenantBoundaryCode(),
      `the skip's household has boundary ${skip.household?.boundaryCode ?? '(none)'}`,
    );
    const visit = await fixture.writeVisit(
      {
        visitId: 'dastak-test-boundary-v',
        workerId: '',
        startedAt: '',
        endedAt: '',
        gps: { ...at, accuracyM: 5 },
        doorwayFrame: '',
        frames: [],
        transcript: 'test door',
        round: 1,
      },
      {
        household: { headName: 'Testhead', memberCount: 1, landmark: '', boundaryCode: '', ...at },
        individuals: [{ name: 'Testhead', isHead: true, age: 34 }],
        scenario: { id: 'normal_delivery', confidence: 1 },
        sop: [],
        delivery: [],
        eligibility: [],
        gaps: [],
        hcmOutcome: 'delivered',
        allClear: true,
        summarySpoken: '',
      },
    );
    assert(
      visit.household?.boundaryCode === tenantBoundaryCode(),
      `the visit's household has boundary ${visit.household?.boundaryCode ?? '(none)'}`,
    );
    return `both filed under ${tenantBoundaryCode()}`;
  });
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

  await check('b. an age in months survives the conversion to dateOfBirth', async () => {
    // The brain reports an infant's age as a fraction of a year because the
    // SPAQ band is decided in months. Flooring to whole years - which this
    // used to do - put every child at the door on the same 1 January.
    const monthsSince = (dob: string): number => {
      const [day, month, year] = dob.split('/').map(Number) as [number, number, number];
      const now = new Date();
      return (
        (now.getUTCFullYear() - year) * 12 + (now.getUTCMonth() + 1 - month) + (now.getUTCDate() >= day ? 0 : -1)
      );
    };
    for (const months of [3, 11, 12, 30, 59]) {
      const dob = dateOfBirthFromAge(months / 12);
      const got = monthsSince(dob);
      assert(
        Math.abs(got - months) <= 1,
        `${months} months became dateOfBirth ${dob}, which reads back as ${got} months`,
      );
    }
    return `3, 11, 12, 30 and 59 months all round-trip within a month (e.g. 11 -> ${dateOfBirthFromAge(11 / 12)})`;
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
    for (const type of [SMC_PROJECT_TYPE(), 'AZT']) {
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
        boundaryCode: BOUNDARY_CODE(),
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
      client.searchHouseholdsNear(DOOR.lat, DOOR.lng, 30, BOUNDARY_CODE()),
    );
    assert(scoped.ms < unscoped.ms, 'the boundary-scoped search was not faster');
    return (
      `unscoped ${unscoped.ms} ms (${unscoped.value.length} found), ` +
      `scoped to ${BOUNDARY_CODE()} ${scoped.ms} ms (${scoped.value.length} found)`
    );
  });

  await check('e. the first door in a new area answers within the budget', async () => {
    // Nothing learned yet. This household is filed under another boundary, so
    // only the background search can find it.
    clearBoundaryHints();
    const { body, ms } = await postDuplicateCheck(DOOR);
    assert(ms < 2000, `took ${ms} ms`);
    assert(body.spoken.length > 0, 'no spoken line');
    return `${ms} ms, status ${body.status} - "${body.spoken}"`;
  });

  await check('e. POST /api/duplicate/check says possible_match, under 2 s', async () => {
    // The background search above is still running and will teach us the boundary.
    const learned = await waitForBoundaryHint(DOOR.lat, DOOR.lng);
    assert(learned, 'the slow path never produced a boundary hint');

    const { body, ms } = await postDuplicateCheck(DOOR);
    assert(body.status === 'possible_match', `status was "${body.status}"`);
    assert(ms < 2000, `took ${ms} ms`);
    // The exact words, because they name the two commands the worker must say
    // next and they claim nothing about doses - household _search does not
    // return what was handed over, so a count here would be invented.
    assert(body.spoken === duplicateLines().match, `the spoken line was "${body.spoken}"`);
    assert(!/\d/.test(body.spoken), 'the spoken line names a number; it must not claim a dose count');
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
    const answer = await checkDuplicate(DOOR, { client, recordedDoors: hcmOnly, budgetMs: 0 });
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

/**
 * The campaign, found by name rather than by project type.
 *
 * `Dastak_Dec_2026` is **six projects**, one per boundary level, chained by
 * `parent` and sharing one campaign `referenceID`. The one that matters is
 * the leaf — the Community-level project — because that is where the
 * reference app files tasks and it is what `config/tenants/kb.json` points
 * at. By name and not by `projectType`, because tenant `kb` holds 10,852
 * other `MR-DN` projects (the older `SMCKarnataka` campaign) and a search by
 * type finds one of those first.
 */
async function findCampaign(
  client: LiveHcmClient,
): Promise<{ leaf: SmcProject; all: SmcProject[] } | null> {
  try {
    const res = await client.rawPost<{ Project?: SmcProject[]; TotalCount?: number }>(
      HCM_PATHS.projectSearch,
      { Projects: [{ tenantId: TENANT(), name: CAMPAIGN_NAME }] },
      'search the campaign by name',
      { tenantId: TENANT(), limit: 20, offset: 0 },
    );
    const all = res.Project ?? [];
    if (!all.length) return null;
    const configured = loadTenantConfig(TENANT()).projectId;
    // Prefer the project the config names; fall back to the deepest one.
    const leaf =
      all.find((project) => project.id === configured) ??
      all.find((project) => project.address?.boundaryType === 'Community') ??
      all[0]!;
    return { leaf, all };
  } catch {
    return null;
  }
}

/** The older SMC campaign, kept so the inventory check still reports it. */
// Nothing calls this yet; see docs/reports/2026-12-23-quality.md.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function findSmcProject(client: LiveHcmClient): Promise<SmcProject | null> {
  try {
    const res = await client.rawPost<{ Project?: SmcProject[]; TotalCount?: number }>(
      HCM_PATHS.projectSearch,
      { Projects: [{ tenantId: TENANT(), projectType: SMC_PROJECT_TYPE() }] },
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

  log('\nPHASE B - the campaign');

  await check('a. the configured projectId is this campaign', async () => {
    const configured = loadTenantConfig(TENANT()).projectId;
    assert(
      configured === project.id,
      `config/tenants/kb.json names ${configured}, which is not the campaign project ${project.id}`,
    );
    return (
      `${configured} - "${project.name}" ${project.projectNumber}, ` +
      `${project.address?.boundaryType ?? '?'} level at ${project.address?.boundary ?? '-'}, ` +
      `isTaskEnabled ${project.isTaskEnabled}`
    );
  });

  await check('a. the configured boundaryCode is this campaign\'s', async () => {
    const configured = tenantBoundaryCode(TENANT());
    assert(
      configured === project.address?.boundary,
      `kb.json names ${configured}, the campaign project is at ${project.address?.boundary}`,
    );
    return `${configured}`;
  });

  await check('a. the configured SPAQ variants are the campaign\'s own', async () => {
    const config = loadTenantConfig(TENANT());
    const fromProject = new Map<string, string>();
    for (const cycle of type?.cycles ?? []) {
      for (const delivery of cycle.deliveries ?? []) {
        for (const dose of delivery.doseCriteria ?? []) {
          for (const variant of dose.ProductVariants ?? []) {
            if (variant.productVariantId) {
              fromProject.set(variant.name ?? variant.productVariantId, variant.productVariantId);
            }
          }
        }
      }
    }
    assert(fromProject.size > 0, 'the project type names no product variants');
    const mismatched = config.products.filter(
      (product) => fromProject.get(product.name) !== product.productVariantId,
    );
    assert(
      !mismatched.length,
      `config names ${mismatched
        .map((product) => `${product.name}=${product.productVariantId}`)
        .join(', ')}; the campaign says ${[...fromProject]
        .map(([name, id]) => `${name}=${id}`)
        .join(', ')}`,
    );
    return [...fromProject].map(([name, id]) => `${name} -> ${id}`).join('; ');
  });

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
          { cause: err },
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
        boundaryCode: BOUNDARY_CODE(),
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
        boundaryCode: BOUNDARY_CODE(),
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

  await check('e. (6) which no-resource statuses the sandbox can read at all', async () => {
    // A status the sandbox's own enum does not hold is read as null and
    // answered "status must not be null" - which is how an absent child failed
    // to save on 23 Dec. Each status below is in the sandbox's no-resource
    // list, so sending it WITH a resource is always rejected and never writes:
    // TASK_NOT_ALLOWED means the status was understood, NotNull that it was not.
    assert(productVariantId, 'no product variant to send');
    const candidates = [
      'BENEFICIARY_REFUSED',
      'BENEFICIARY_ABSENT',
      'NOT_ADMINISTERED',
      'ADMINISTRATION_FAILED',
      'CLOSED_HOUSEHOLD',
      'BENEFICIARY_DIED',
      'BENEFICIARY_MIGRATED',
    ] as const;
    const known: string[] = [];
    const unknown: string[] = [];
    for (const status of candidates) {
      try {
        await client.createTask({
          clientReferenceId: clientRef(VISIT_ID, 'ptprobe'),
          projectId: target.id,
          projectBeneficiaryClientReferenceId: targetRefs.beneficiary,
          ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
          status,
          actualStartDate: Date.now(),
          resources: [{ productVariantId, quantity: 0, isDelivered: false }],
          lat: DOOR.lat,
          lng: DOOR.lng,
        });
        throw new Error(`${status} with a resource was ACCEPTED`);
      } catch (err) {
        const code = err instanceof HcmError ? err.code : undefined;
        if (code === 'TASK_NOT_ALLOWED') known.push(status);
        else if (code?.startsWith('NotNull')) unknown.push(status);
        else throw err;
      }
    }
    const absent = TASK_STATUS_BY_LINE.absent ?? 'no task';
    const found = `readable: ${known.join(', ') || 'none'}; NOT readable: ${unknown.join(', ') || 'none'}`;
    assert(known.includes(absent), `an absent child is sent as ${absent}, which the sandbox cannot read. ${found}`);
    return `${found}; an absent child is sent as ${absent}`;
  });

  log('\nPHASE B - the age band at its edge');

  await check('a child of exactly 11 months: which band does the campaign put them in?', async () => {
    // H14 in specs/smc-scenarios.md is an eleven-month-old, and the band
    // boundary is exactly there. The campaign's own dose criteria are the
    // answer, so read them rather than infer: this sandbox's conditions are
    // INCLUSIVE at both ends (`3<=ageandage<=11`), while the older
    // SMCKarnataka campaign's were `3<=age<11` and left 11 months in no band
    // at all.
    const conditions = (type?.cycles ?? []).flatMap((cycle) =>
      (cycle.deliveries ?? []).flatMap((delivery) =>
        (delivery.doseCriteria ?? []).map((dose) => ({
          condition: dose.condition ?? '',
          product: dose.ProductVariants?.[0]?.name ?? dose.ProductVariants?.[0]?.productVariantId,
        })),
      ),
    );
    const covering = conditions.filter(({ condition }) => {
      const bounds = /(\d+)\s*<(=?)\s*age\s*and\s*age\s*<(=?)\s*(\d+)/.exec(
        condition.replace(/\s+/g, ''),
      );
      if (!bounds) return false;
      const [, low, lowEq, highEq, high] = bounds;
      const lowOk = lowEq ? 11 >= Number(low) : 11 > Number(low);
      const highOk = highEq ? 11 <= Number(high) : 11 < Number(high);
      return lowOk && highOk;
    });
    const products = [...new Set(covering.map(({ product }) => product))];
    assert(
      products.length === 1 && products[0] === 'SPAQ 1',
      `11 months falls in ${products.length} band(s): ${products.join(', ') || 'none'}. ` +
        `The conditions are: ${[...new Set(conditions.map((c) => c.condition))].join(' | ')}`,
    );
    const config = loadTenantConfig(TENANT()) as { campaign?: { ageBands?: Array<{ label: string; minAgeMonths: number; maxAgeMonths: number }> } };
    const band = config.campaign?.ageBands?.find(
      (candidate) => 11 >= candidate.minAgeMonths && 11 <= candidate.maxAgeMonths,
    );
    assert(band, 'the tenant config has no SPAQ band covering 11 months');
    return (
      `SPAQ 1 - the campaign's conditions are inclusive at both ends, so 11 months is ` +
      `in the 3-11 band and not in a gap; the config agrees ("${band.label}")`
    );
  });

  await check('HCM accepts SPAQ 1 for a child of exactly 11 months', async () => {
    // The band being right on paper is not the same as HCM taking it, and the
    // live answer turns out to be weaker than it looks: see below.
    const dob = dateOfBirthFromAge(11 / 12);
    const individual = await (async () => {
      const existing = await client.findIndividualByRef(REFS.eleven);
      if (existing) return existing;
      return client.createIndividual({
        clientReferenceId: REFS.eleven,
        name: 'Dastak Eleven Months',
        gender: 'FEMALE',
        age: 11 / 12,
      });
    })();
    noteCreated('individual (11-month probe)', individual.clientReferenceId, individual.id);

    let beneficiaryId: string | undefined;
    try {
      const beneficiary = await client.createBeneficiary({
        clientReferenceId: REFS.elevenBeneficiary,
        projectId: target.id,
        beneficiaryClientReferenceId: REFS.eleven,
        beneficiaryId: individual.id,
        dateOfRegistration: Date.now(),
      });
      beneficiaryId = beneficiary.id;
      noteCreated('beneficiary (11-month probe)', beneficiary.clientReferenceId, beneficiary.id);
    } catch (err) {
      if (!(err instanceof HcmError && err.code === 'DUPLICATE_ENTITY')) throw err;
      noteCreated('beneficiary (11-month probe)', REFS.elevenBeneficiary, '(already present)');
    }

    const spaq1 = loadTenantConfig(TENANT()).products.find((p) => p.name === 'SPAQ 1');
    assert(spaq1, 'no SPAQ 1 in the tenant config');
    try {
      const task = await client.createTask({
        clientReferenceId: REFS.elevenTask,
        projectId: target.id,
        projectBeneficiaryClientReferenceId: REFS.elevenBeneficiary,
        ...(beneficiaryId ? { projectBeneficiaryId: beneficiaryId } : {}),
        status: 'ADMINISTRATION_SUCCESS',
        actualStartDate: Date.now(),
        actualEndDate: Date.now(),
        resources: [{ productVariantId: spaq1.productVariantId, quantity: 1, isDelivered: true }],
        lat: DOOR.lat,
        lng: DOOR.lng,
        boundaryCode: BOUNDARY_CODE(),
      });
      noteCreated('task (11-month probe)', task.clientReferenceId, task.id);
      return `YES - ${task.status}, 1 x ${spaq1.productVariantId}, dateOfBirth ${dob}`;
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('task (11-month probe)', REFS.elevenTask, '(already present)');
        return `YES - accepted on an earlier run (dateOfBirth ${dob})`;
      }
      throw err;
    }
  });

  await check('but HCM does not check the variant against the dose criteria at all', async () => {
    // Worth knowing before anyone trusts HCM to catch a banding mistake. SPAQ
    // 2 for the same eleven-month-old is outside every dose condition on the
    // project, and the task service takes it without a word — so getting the
    // band right is entirely Dastak's job, and reading the record back is the
    // only way to prove it was.
    const spaq2 = loadTenantConfig(TENANT()).products.find((p) => p.name === 'SPAQ 2');
    assert(spaq2, 'no SPAQ 2 in the tenant config');
    try {
      const task = await client.createTask({
        clientReferenceId: REFS.elevenWrongBand,
        projectId: target.id,
        projectBeneficiaryClientReferenceId: REFS.elevenBeneficiary,
        status: 'ADMINISTRATION_SUCCESS',
        actualStartDate: Date.now(),
        resources: [{ productVariantId: spaq2.productVariantId, quantity: 1, isDelivered: true }],
        lat: DOOR.lat,
        lng: DOOR.lng,
      });
      noteCreated('task (wrong-band probe)', task.clientReferenceId, task.id);
      return 'confirmed - SPAQ 2 for an 11-month-old was accepted; the banding is ours to get right';
    } catch (err) {
      if (err instanceof HcmError && err.code === 'DUPLICATE_ENTITY') {
        noteCreated('task (wrong-band probe)', REFS.elevenWrongBand, '(already present)');
        return 'confirmed on an earlier run - an out-of-band variant is accepted';
      }
      return `HCM DOES validate the band after all: ${err instanceof Error ? err.message : err}`;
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
// Phase C — a whole visit, per child
// ---------------------------------------------------------------------------

/**
 * S4's scripted households, replayed through `writeVisit`.
 *
 * The **expected** half of each fixture is the input here, not the transcript:
 * the brain's job is turning a conversation into a `VisitResult` and
 * `test:brain` / `eval:brain` already check that. What this phase checks is
 * the half after it — that the right HCM records come out of a `VisitResult`
 * and can be found again with the right per-child statuses.
 *
 * Four doors and a skip, chosen because each writes something the others do
 * not: H1 a plain delivery, H3 a refusal (no resources), H7 a referral (no
 * task at all), H11 two doses in different SPAQ bands alongside a child who
 * is not due one, and H12 a closed household.
 */
const PHASE_C_FIXTURES = [
  'h01_normal_delivery_sop_followed',
  'h03_refusal_sop_followed',
  'h07_health_case_sop_followed',
  'h10_child_absent',
  'h11_mixed_ages',
] as const;

/**
 * The boundary every Phase C household is filed under.
 *
 * The campaign's own Community-level project sits here, so a household filed
 * against it is internally consistent: same tenant, same boundary, same
 * project. The fixtures' coordinates are central Bengaluru and this boundary
 * is not actually over them — HCM does not check one against the other — so
 * the coordinate is the honest part and the boundary is the campaign's.
 */
const CAMPAIGN_BOUNDARY = (): string => {
  const code = tenantBoundaryCode();
  if (!code) throw new Error('tenant config has no boundaryCode');
  return code;
};

/** Visit ids for Phase C. Fixed, so a tenth run writes what the first did. */
const phaseCVisitId = (fixture: string): string => `${VISIT_ID}-${fixture.slice(0, 3)}`;
const SKIP_VISIT_ID = `${VISIT_ID}-h12`;

interface FixtureDelivery {
  name: string;
  product?: string;
  status: DeliveryLine['status'];
  referralReason?: ReferralReason;
}

interface FixtureFile {
  name: string;
  description: string;
  capture: VisitCapture;
  expected: {
    scenarioId: string;
    hcmOutcome: HcmOutcome;
    headName: string;
    memberCount: number;
    names: string[];
    deliveries?: FixtureDelivery[];
  };
}

/** `server/brain/fixtures/` — beside the source, never copied into `dist`. */
function fixturesDir(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'server', 'brain', 'fixtures'), // dist/server/hcm
    path.resolve(__dirname, '..', 'brain', 'fixtures'), // run from source
    path.resolve(process.cwd(), 'server', 'brain', 'fixtures'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]!;
}

function readFixture(name: string): FixtureFile {
  return JSON.parse(fs.readFileSync(path.join(fixturesDir(), `${name}.json`), 'utf8')) as FixtureFile;
}

/**
 * An age in years for a child the expected block only names.
 *
 * The fixtures' expected blocks carry the product, not the age — the product
 * IS the band, and the band is what decides the dose — so a representative
 * age inside the band is enough to exercise the write. It is written here
 * rather than guessed at the call site so that it is obviously a stand-in.
 */
function ageYearsForProduct(product: string | undefined): number | undefined {
  if (product === 'SPAQ 1') return 10 / 12; // 10 months, inside 3–11
  if (product === 'SPAQ 2') return 30 / 12; // 30 months, inside 12–59
  return undefined;
}

/** Build the `VisitResult` the fixture says the brain should have produced. */
function resultFromFixture(fixture: FixtureFile): VisitResult {
  const { expected, capture } = fixture;
  const deliveries = expected.deliveries ?? [];

  const individuals: VisitResult['individuals'] = expected.names.map((name) => {
    const line = deliveries.find((delivery) => delivery.name === name);
    const age = ageYearsForProduct(line?.product);
    return {
      name,
      isHead: name === expected.headName,
      ...(age !== undefined ? { age } : {}),
    };
  });

  const delivery: DeliveryLine[] = deliveries.map((line) => ({
    individualIndex: expected.names.indexOf(line.name),
    product: line.product ?? '',
    status: line.status,
    ...(line.referralReason ? { referralReason: line.referralReason } : {}),
  }));

  return {
    household: {
      headName: expected.headName,
      memberCount: expected.memberCount,
      landmark: '',
      boundaryCode: CAMPAIGN_BOUNDARY(),
      lat: capture.gps.lat,
      lng: capture.gps.lng,
    },
    individuals,
    scenario: { id: expected.scenarioId, confidence: 1 },
    sop: [],
    delivery,
    eligibility: [],
    gaps: [],
    hcmOutcome: expected.hcmOutcome,
    allClear: true,
    summarySpoken: '',
  };
}

/** The product variant id a line should have reached HCM as. */
function expectedVariantId(product: string): string {
  const config = loadTenantConfig(TENANT());
  return (
    config.products.find((candidate) => candidate.name.toLowerCase() === product.toLowerCase())
      ?.productVariantId ?? product
  );
}

async function phaseC(state: SmokeState): Promise<void> {
  const { client } = state;

  log('\nPHASE C - a whole visit, written per child');

  for (const name of PHASE_C_FIXTURES) {
    const fixture = readFixture(name);
    const visitId = phaseCVisitId(name);
    const capture: VisitCapture = { ...fixture.capture, visitId };
    const result = resultFromFixture(fixture);
    const lines = result.delivery;
    const shape = lines.length
      ? lines.map((line) => `${result.individuals[line.individualIndex]?.name}:${line.status}`).join(' ')
      : 'no children under five';

    let receipt: VisitReceipt | undefined;

    await check(`writeVisit ${name} (${shape})`, async () => {
      receipt = await client.writeVisit(capture, result);
      assert(receipt.household, 'no household in the receipt');
      noteCreated(`household (${name})`, receipt.household.clientReferenceId, receipt.household.id || '(already present)');
      for (const individual of receipt.individuals) {
        noteCreated(`individual (${name})`, individual.clientReferenceId, individual.id || '(already present)');
      }
      for (const member of receipt.members) {
        noteCreated(`member (${name})`, member.clientReferenceId, member.id || '(already present)');
      }
      for (const child of receipt.children) {
        if (child.beneficiary) {
          noteCreated(`beneficiary (${name}, ${child.name})`, child.beneficiary.clientReferenceId, child.beneficiary.id || '(already present)');
        }
        if (child.task) {
          noteCreated(`task ${child.task.status} (${name}, ${child.name})`, child.task.clientReferenceId, child.task.id || '(already present)');
        }
        if (child.referral) {
          noteCreated(`referral ${child.referral.symptom} (${name}, ${child.name})`, child.referral.clientReferenceId, child.referral.id || '(already present)');
        }
      }
      assert(
        receipt.children.length === lines.length,
        `${lines.length} delivery lines produced ${receipt.children.length} child receipts`,
      );
      return (
        `${receipt.individuals.length} individuals, ${receipt.members.length} members, ` +
        receipt.children
          .map(
            (child) =>
              `${child.name}=${child.status}` +
              (child.task ? `/${child.task.status}` : '') +
              (child.referral ? `/referral ${child.referral.symptom}` : '') +
              (child.beneficiary ? '' : '/no beneficiary'),
          )
          .join(', ')
      );
    });

    await check(`${name} is found again through HCM search, per child`, async () => {
      const found = await client.findVisit(visitId);
      assert(found.household, `household ${clientRef(visitId, 'hh')} was not found`);
      assert(
        found.individuals.length === result.individuals.length,
        `${result.individuals.length} individuals written, ${found.individuals.length} found`,
      );

      const details: string[] = [];
      for (const line of lines) {
        const who = result.individuals[line.individualIndex]?.name ?? '?';
        const beneRef = clientRef(visitId, REF_SUFFIX.beneficiary(line.individualIndex));
        const taskRef = clientRef(visitId, REF_SUFFIX.task(line.individualIndex));
        const referralRef = clientRef(visitId, REF_SUFFIX.referral(line.individualIndex));

        const beneficiary = found.beneficiaries.find((row) => row.clientReferenceId === beneRef);
        const task = found.tasks.find((row) => row.clientReferenceId === taskRef);
        const referral = found.referrals.find((row) => row.clientReferenceId === referralRef);

        if (line.status === 'not_due') {
          // The one case where finding nothing is the pass: a child outside
          // 3-59 months is registered and owes no dose, so a beneficiary here
          // would put them in the campaign's denominator.
          assert(!beneficiary, `${who} is not due a dose but has a project beneficiary`);
          assert(!task, `${who} is not due a dose but has a task`);
          details.push(`${who}: registered only`);
          continue;
        }

        assert(beneficiary, `${who} (${line.status}) has no project beneficiary in HCM`);

        if (line.status === 'referred') {
          assert(!task, `${who} was referred but HCM has a delivery task for them`);
          assert(referral, `${who} was referred but HCM has no HFReferral`);
          const wanted = symptomForReason(line.referralReason);
          assert(
            referral.symptom === wanted,
            `${who}: referral symptom is "${referral.symptom}", expected "${wanted}"`,
          );
          details.push(`${who}: referral ${referral.symptom}, no task`);
          continue;
        }

        assert(task, `${who} (${line.status}) has no task in HCM`);
        const wantedStatus = TASK_STATUS_BY_LINE[line.status];
        assert(
          task.status === wantedStatus,
          `${who}: task status is ${task.status}, expected ${wantedStatus}`,
        );

        const resources = task.resources ?? [];
        if (line.status === 'delivered') {
          const wantedVariant = expectedVariantId(line.product);
          assert(
            resources.length === 1,
            `${who}: a delivery carries ${resources.length} resources, expected exactly 1`,
          );
          assert(
            resources[0]!.productVariantId === wantedVariant,
            `${who}: dosed with ${resources[0]!.productVariantId}, expected ${wantedVariant} (${line.product})`,
          );
          assert(resources[0]!.isDelivered, `${who}: the resource is not marked delivered`);
          details.push(`${who}: ${task.status}, 1 x ${line.product}`);
        } else {
          // Status and resources are coupled in BOTH directions. An "unable to
          // deliver" that carried a blister would be a delivery nobody made.
          assert(
            resources.length === 0,
            `${who}: ${task.status} carries ${resources.length} resources, expected none`,
          );
          details.push(`${who}: ${task.status}, no resources`);
        }
      }

      return `household ${found.household.id}, ${found.individuals.length} individuals; ${details.join('; ')}`;
    });

    await check(`${name} written twice creates nothing new`, async () => {
      // The whole retry story in one check. Every clientReferenceId is derived
      // from the visit id, so the second send walks into HCM's own duplicate
      // protection at every step rather than filing a second household.
      const before = await client.findVisit(visitId);
      const again = await client.writeVisit(capture, result);
      const after = await client.findVisit(visitId);

      assert(
        after.household?.id === before.household?.id,
        `the household id changed: ${before.household?.id} -> ${after.household?.id}`,
      );
      for (const [what, b, a] of [
        ['individuals', before.individuals, after.individuals],
        ['members', before.members, after.members],
        ['beneficiaries', before.beneficiaries, after.beneficiaries],
        ['tasks', before.tasks, after.tasks],
        ['referrals', before.referrals, after.referrals],
      ] as const) {
        assert(a.length === b.length, `${what}: ${b.length} before the resend, ${a.length} after`);
      }
      // Members are found by clientReferenceId too (`HouseholdMembers`), so a
      // resend reuses each one, with its id, rather than adding it again.
      assert(
        after.members.length === result.individuals.length,
        `members: ${result.individuals.length} written, ${after.members.length} found by reference`,
      );
      const resent = again.children.filter((child) => child.alreadyPresent || child.status === 'not_due');
      assert(
        resent.length === again.children.length,
        `${again.children.length - resent.length} children were written again rather than recognised`,
      );
      return (
        `1 household, ${after.individuals.length} individuals, ${after.members.length} members, ` +
        `${after.beneficiaries.length} beneficiaries, ${after.tasks.length} tasks, ` +
        `${after.referrals.length} referrals - unchanged`
      );
    });
  }

  log('\nPHASE C - the skip (H12, nobody home)');

  const skip: SkipRecord = {
    visitId: SKIP_VISIT_ID,
    lat: 12.9349,
    lng: 77.6251,
    doorwayFrame: '',
    reason: 'closed',
    spokenReason: 'Nobody home. The neighbour says the family is away today.',
    headName: 'Fernandes',
    hcmOutcome: 'closed',
  };

  await check('writeSkip files a closed household with the head name', async () => {
    const receipt = await client.writeSkip(skip);
    assert(receipt.household, 'no household');
    assert(receipt.head, 'no head individual');
    assert(receipt.task, 'no task');
    noteCreated('household (skip h12)', receipt.household.clientReferenceId, receipt.household.id || '(already present)');
    noteCreated('individual (skip h12 head)', receipt.head.clientReferenceId, receipt.head.id || '(already present)');
    if (receipt.member) {
      noteCreated('member (skip h12)', receipt.member.clientReferenceId, receipt.member.id || '(already present)');
    }
    if (receipt.beneficiary) {
      noteCreated('beneficiary (skip h12)', receipt.beneficiary.clientReferenceId, receipt.beneficiary.id || '(already present)');
    }
    noteCreated('task CLOSED_HOUSEHOLD (skip h12)', receipt.task.clientReferenceId, receipt.task.id || '(already present)');
    assert(
      receipt.task.status === 'CLOSED_HOUSEHOLD',
      `task status is ${receipt.task.status}, expected CLOSED_HOUSEHOLD`,
    );
    return (
      `head "${receipt.head.name}", memberCount ${receipt.household.memberCount} ` +
      `(the reference app's own default), task ${receipt.task.status} with no resources`
    );
  });

  await check('the skip is found again, and carries no reason', async () => {
    const found = await client.findVisit(SKIP_VISIT_ID);
    assert(found.household, 'the closed household was not found');
    const task = found.tasks.find(
      (row) => row.clientReferenceId === clientRef(SKIP_VISIT_ID, REF_SUFFIX.task(0)),
    );
    assert(task, 'the CLOSED_HOUSEHOLD task was not found');
    assert(task.status === 'CLOSED_HOUSEHOLD', `status is ${task.status}`);
    assert((task.resources ?? []).length === 0, 'the closed-household task carries resources');
    const head = found.individuals.find(
      (row) => row.clientReferenceId === clientRef(SKIP_VISIT_ID, REF_SUFFIX.individual(0)),
    );
    assert(head, 'the head individual was not found');
    assert(head.name === skip.headName, `head name is "${head.name}", expected "${skip.headName}"`);
    return (
      `household ${found.household.id}, head "${head.name}", task ${task.status}; ` +
      `the reason "${skip.reason}" is in Dastak's record only, as the campaign configures none`
    );
  });

  await check('the skip written twice creates nothing new', async () => {
    const before = await client.findVisit(SKIP_VISIT_ID);
    const again = await client.writeSkip(skip);
    const after = await client.findVisit(SKIP_VISIT_ID);
    assert(again.alreadyPresent, 'the resend wrote records rather than recognising them');
    assert(
      after.household?.id === before.household?.id,
      `the household id changed: ${before.household?.id} -> ${after.household?.id}`,
    );
    assert(
      after.tasks.length === before.tasks.length,
      `${before.tasks.length} tasks before the resend, ${after.tasks.length} after`,
    );
    return `every record came back already present; 1 household, ${after.tasks.length} task`;
  });

  log('\nPHASE C - the duplicate check at a door Dastak wrote');

  const written = { lat: 12.933, lng: 77.6245, accuracyM: 5 };
  const south = { ...written, lat: written.lat - 0.0009 };

  await check('a household written with no boundary is filed under the tenant\'s', async () => {
    const visitId = `${VISIT_ID}-dup`;
    await client.writeSkip({ ...skip, visitId, lat: written.lat, lng: written.lng });
    const found = await client.findVisit(visitId);
    assert(
      found.household?.boundaryCode === tenantBoundaryCode(),
      `boundary is ${found.household?.boundaryCode ?? '(none)'}`,
    );
    noteCreated('household (duplicate check)', clientRef(visitId, 'hh'), found.household!.id);
    return `${found.household!.id} under ${found.household!.boundaryCode}`;
  });

  await check('first check in a new area: possible_match at that door, under 2 s', async () => {
    clearBoundaryHints();
    const { body, ms } = await postDuplicateCheck(written);
    assert(body.status === 'possible_match', `status "${body.status}" - "${body.spoken}"`);
    assert(ms < 2000, `took ${ms} ms`);
    return `${ms} ms`;
  });

  await check('100 m south of it: clear, under 2 s', async () => {
    clearBoundaryHints();
    const { body, ms } = await postDuplicateCheck(south);
    assert(body.spoken === duplicateLines().clear, `"${body.spoken}"`);
    assert(ms < 2000, `took ${ms} ms`);
    return `${ms} ms`;
  });

  await check("Dastak's own record holds what HCM has no field for", async () => {
    // The point of server/db. The refusal reason below is the caregiver's own
    // words from H3 and there is nowhere in HCM to put it.
    const fixture = readFixture('h03_refusal_sop_followed');
    const visitId = phaseCVisitId('h03_refusal_sop_followed');
    const result = resultFromFixture(fixture);
    const line = result.delivery[0];
    assert(line, 'H3 has no delivery line');
    line.refusalReason = 'Afraid of side effects; a neighbour’s child vomited after a dose.';

    const saved = await saveVisit(
      visitRecord({ ...fixture.capture, visitId }, result, { [clientRef(visitId, 'hh')]: 'see HCM' }),
    );
    assert(saved, `the visit store could not be opened: ${await visitStoreError()}`);

    const stored = await getVisit(visitId);
    assert(stored, 'the visit was not read back');
    assert(
      stored.children[0]?.refusalReason === line.refusalReason,
      `the refusal reason came back as "${stored.children[0]?.refusalReason}"`,
    );
    assert(stored.result, 'the full VisitResult was not kept');
    return (
      `${stored.children.length} child lines kept with the refusal reason, the SOP check and ` +
      (process.env.TEAMDB_URL
        ? 'the whole VisitResult, on the team database'
        : `the whole VisitResult, at ${visitStorePath()} - lost on redeploy`)
    );
  });

  await check('checklist answers reach the task, and only the known ones (#283)', async () => {
    // H1's household with a second, refused child: eligibility answers for
    // both, the delivery checklist for the dosed one only. Made-up names. A
    // visit id of its own, so the tasks are created with the answers rather
    // than found from an earlier run without them.
    const fixture = readFixture('h01_normal_delivery_sop_followed');
    const visitId = `${VISIT_ID}-chk`;
    const base = resultFromFixture(fixture);
    const dosed = base.delivery[0];
    assert(dosed, 'H1 has no delivery line');
    const refusedIndex = base.individuals.length;
    const result: VisitResult = {
      ...base,
      individuals: [...base.individuals, { name: 'Meena Testchild', isHead: false, age: 2 }],
      household: { ...base.household, memberCount: base.household.memberCount + 1 },
      delivery: [...base.delivery, { individualIndex: refusedIndex, product: 'SPAQ 2', status: 'refused' }],
      hcmOutcome: 'delivered',
      eligibility: [
        { individualIndex: dosed.individualIndex, sick: false, fever: false, spaqRecently: false },
        { individualIndex: refusedIndex, sick: false, fever: null, spaqRecently: true },
      ],
      sop: [
        { item: 'Give the health talk', kind: 'action', status: 'covered' },
        { item: 'Hand over the tablets for days 2 and 3', kind: 'action', status: 'covered' },
      ],
    };
    await client.writeVisit({ ...fixture.capture, visitId }, result);

    const refs = [dosed.individualIndex, refusedIndex].map((i) => clientRef(visitId, REF_SUFFIX.task(i)));
    const body = await client.rawPost<{ Tasks?: Array<{ clientReferenceId: string; additionalFields?: { fields?: Array<{ key: string; value: string }> } }> }>(
      HCM_PATHS.taskSearch,
      { Task: { clientReferenceId: refs } },
      'smoke checklist read-back',
      { tenantId: TENANT(), limit: refs.length, offset: 0, includeDeleted: false },
    );
    const fieldsOf = (ref: string) =>
      Object.fromEntries(
        (body.Tasks?.find((t) => t.clientReferenceId === ref)?.additionalFields?.fields ?? [])
          .filter((f) => /^(ec\d|ACTION\d)$/.test(f.key))
          .map((f) => [f.key, f.value] as const)
          .sort(([a], [b]) => a.localeCompare(b)),
      );
    const [dosedFields, refusedFields] = refs.map(fieldsOf);
    const want = (got: Record<string, string>, expected: Record<string, string>, who: string) =>
      assert(
        JSON.stringify(got) === JSON.stringify(expected),
        `${who}: HCM holds ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`,
      );
    want(dosedFields!, { ACTION1: 'true', ACTION3: 'true', ec1: 'NO', ec2: 'NO', ec3: 'YES' }, 'dosed child');
    // fever unknown: left out. SPAQ given recently: ec3 NO. No delivery checklist for a refusal.
    want(refusedFields!, { ec1: 'NO', ec3: 'NO' }, 'refused child');
    return `dosed ${JSON.stringify(dosedFields)}; refused ${JSON.stringify(refusedFields)} (visit ${visitId})`;
  });

  await check('a referred child has its eligibility answers on the referral, and no task (#283)', async () => {
    // H7's referral (made-up names) under a visit id of its own, so the
    // referral is created with the answers rather than found from an earlier run.
    const fixture = readFixture('h07_health_case_sop_followed');
    const visitId = `${VISIT_ID}-chkr`;
    const base = resultFromFixture(fixture);
    const referred = base.delivery[0];
    assert(referred?.status === 'referred', 'H7 has no referred child');
    const result: VisitResult = {
      ...base,
      eligibility: [{ individualIndex: referred.individualIndex, sick: true, fever: false, spaqRecently: false }],
    };
    await client.writeVisit({ ...fixture.capture, visitId }, result);

    const referralRef = clientRef(visitId, REF_SUFFIX.referral(referred.individualIndex));
    const taskRef = clientRef(visitId, REF_SUFFIX.task(referred.individualIndex));
    const read = await client.rawPost<{ HFReferrals?: Array<{ clientReferenceId: string; additionalFields?: { fields?: Array<{ key: string; value: string }> } }> }>(
      HCM_PATHS.referralSearch,
      { HFReferral: { clientReferenceId: [referralRef] } },
      'smoke referral checklist read-back',
      { tenantId: TENANT(), limit: 1, offset: 0, includeDeleted: false },
    );
    const referral = read.HFReferrals?.find((r) => r.clientReferenceId === referralRef);
    assert(referral, `referral ${referralRef} was not found`);
    const got = Object.fromEntries(
      (referral.additionalFields?.fields ?? [])
        .filter((f) => /^(ec\d|ACTION\d)$/.test(f.key))
        .map((f) => [f.key, f.value] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
    const expected = { ec1: 'YES', ec2: 'NO', ec3: 'YES' };
    assert(JSON.stringify(got) === JSON.stringify(expected), `HCM holds ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    const found = await client.findVisit(visitId);
    assert(!found.tasks.some((t) => t.clientReferenceId === taskRef), 'a referred child has a task');
    return `referral ${JSON.stringify(got)}, no task (visit ${visitId})`;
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

  await phaseOffline();

  if (!process.env.HCM_URL || !process.env.HCM_USERNAME || !process.env.HCM_PASSWORD) {
    log('\nHCM_URL, HCM_USERNAME and HCM_PASSWORD must be set (dastak/.env). No live check was run.');
    appServer?.close();
    process.exitCode = 1;
    return;
  }

  const state: SmokeState = { client: new LiveHcmClient() };
  await phaseA(state);

  const campaign = await findCampaign(state.client);
  if (!campaign) {
    log('\nPHASE B and C - SKIPPED');
    record(
      'phase B and C',
      'skip',
      `no project named "${CAMPAIGN_NAME}" in tenant ${TENANT()}: the organisers have not created the campaign`,
    );
  } else {
    const { leaf, all } = campaign;
    log(
      `\n(campaign "${CAMPAIGN_NAME}": ${all.length} projects, reference ` +
        `${leaf.referenceID ?? '-'}; using the ${leaf.address?.boundaryType ?? '?'}-level ` +
        `one, ${leaf.projectNumber} - ${leaf.id})`,
    );
    await phaseB(state, leaf);
    await phaseC(state);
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
