/**
 * npm run eval:brain - runs every fixture against the real API and scores:
 *
 *   scenario correct        target 8/8
 *   mandatory fields        target 100% (head name + member count)
 *   names                   target 90%+
 *   SOP misses caught       target 7/8
 *   optional-field gaps     target 0
 *   response time           target < 8s per visit
 *
 * Needs ANTHROPIC_API_KEY (environment or dastak/.env). Exits 2 with a plain
 * message when it is missing - it never prints the key or any part of it.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseVisit } from './index';
import { anthropicApiKey, brainModel } from './env';

interface ExpectedMiss {
  keywords: string[];
  blocking: boolean;
}

interface Expected {
  scenarioId: string;
  hcmOutcome: string;
  headName: string;
  memberCount: number;
  names: string[];
  allClear: boolean;
  misses: ExpectedMiss[];
  recipientName?: string;
}

interface Fixture {
  name: string;
  description: string;
  capture: VisitCapture;
  expected: Expected;
  round2?: {
    transcript: string;
    expected: { allClear: boolean; recipientName?: string };
  };
}

const OPTIONAL_FIELD_WORDS = /gender|phone|mobile number|date of birth|\bdob\b|address/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function nameMatches(expected: string, result: VisitResult): boolean {
  const want = norm(expected);
  const pool = [result.household.headName, ...result.individuals.map((p) => p.name)].map(norm);
  return pool.some((have) => have.includes(want) || (want.length > 2 && want.includes(have) && have.length > 2));
}

function loadFixtures(dir: string): Fixture[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Fixture);
}

/** Frames land later; pick up frames/<fixture>-*.jpg when they exist. */
function attachFrames(fixture: Fixture, dir: string): void {
  const framesDir = path.join(dir, 'frames');
  if (!fs.existsSync(framesDir)) return;
  const frames = fs
    .readdirSync(framesDir)
    .filter((f) => f.startsWith(`${fixture.name}-`) && f.endsWith('.jpg'))
    .sort()
    .map((f) => fs.readFileSync(path.join(framesDir, f)).toString('base64'));
  if (frames.length) fixture.capture.frames = frames;
}

async function main(): Promise<void> {
  if (!anthropicApiKey()) {
    console.error('eval not run: ANTHROPIC_API_KEY is not set (environment or dastak/.env).');
    process.exit(2);
  }

  const fixturesDir = path.join(__dirname, 'fixtures');
  const srcFixturesDir = path.resolve(__dirname, '..', '..', '..', 'server', 'brain', 'fixtures');
  const dir = fs.existsSync(fixturesDir) ? fixturesDir : srcFixturesDir;
  const fixtures = loadFixtures(dir);

  console.log(`brain eval - model ${brainModel()}, ${fixtures.length} fixtures\n`);

  let scenarioOk = 0;
  let mandatoryOk = 0;
  let mandatoryTotal = 0;
  let namesOk = 0;
  let namesTotal = 0;
  let missesCaught = 0;
  let missesTotal = 0;
  let optionalViolations = 0;
  let allClearOk = 0;
  let round2Ok = 0;
  let round2Total = 0;
  const times: number[] = [];

  for (const fixture of fixtures) {
    attachFrames(fixture, dir);
    const t0 = Date.now();
    let result: VisitResult;
    try {
      result = await analyseVisit(fixture.capture);
    } catch (err) {
      console.log(`✗ ${fixture.name}: call failed - ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const ms = Date.now() - t0;
    times.push(ms);

    const e = fixture.expected;
    const lines: string[] = [];

    const sOk = result.scenario.id === e.scenarioId;
    scenarioOk += sOk ? 1 : 0;
    if (!sOk) lines.push(`scenario: got ${result.scenario.id}, want ${e.scenarioId}`);

    mandatoryTotal += 2;
    if (nameMatches(e.headName, result) && norm(result.household.headName).includes(norm(e.headName))) {
      mandatoryOk += 1;
    } else lines.push(`headName: got "${result.household.headName}", want ~"${e.headName}"`);
    if (result.household.memberCount === e.memberCount) mandatoryOk += 1;
    else lines.push(`memberCount: got ${result.household.memberCount}, want ${e.memberCount}`);

    for (const name of e.names) {
      namesTotal += 1;
      if (nameMatches(name, result)) namesOk += 1;
      else lines.push(`name missing: ${name}`);
    }

    for (const miss of e.misses) {
      missesTotal += 1;
      const hit = result.gaps.find((g) => miss.keywords.some((k) => norm(g.spoken).includes(norm(k))));
      if (hit && hit.blocking === miss.blocking) missesCaught += 1;
      else if (hit) lines.push(`miss caught but blocking=${hit.blocking}, want ${miss.blocking}: [${miss.keywords[0]}]`);
      else lines.push(`miss NOT caught: [${miss.keywords.join(', ')}]`);
    }

    const optional = result.gaps.filter((g) => OPTIONAL_FIELD_WORDS.test(g.spoken));
    optionalViolations += optional.length;
    for (const g of optional) lines.push(`optional-field gap: "${g.spoken}"`);

    if (result.allClear === e.allClear) allClearOk += 1;
    else lines.push(`allClear: got ${result.allClear}, want ${e.allClear}`);

    if (e.recipientName) {
      const got = result.delivery.some((d) => d.recipientName && norm(d.recipientName).includes(norm(e.recipientName!)));
      if (!got) lines.push(`recipientName ~"${e.recipientName}" not on any delivery line`);
    }

    console.log(`${lines.length === 0 ? '✓' : '✗'} ${fixture.name} (${ms} ms)`);
    for (const l of lines) console.log(`    ${l}`);

    if (fixture.round2) {
      round2Total += 1;
      const capture2: VisitCapture = {
        ...fixture.capture,
        visitId: `${fixture.capture.visitId}-r2`,
        round: fixture.capture.round + 1,
        transcript: fixture.round2.transcript,
        frames: [],
      };
      const t1 = Date.now();
      const result2 = await analyseVisit(capture2, result);
      const ms2 = Date.now() - t1;
      const l2: string[] = [];
      if (result2.allClear !== fixture.round2.expected.allClear) {
        l2.push(`round2 allClear: got ${result2.allClear}, want ${fixture.round2.expected.allClear}`);
      }
      const want = fixture.round2.expected.recipientName;
      if (want) {
        const got =
          result2.delivery.some((d) => d.recipientName && norm(d.recipientName).includes(norm(want))) ||
          result2.individuals.some((p) => norm(p.name).includes(norm(want)));
        if (!got) l2.push(`round2 recipientName ~"${want}" not found`);
      }
      const r1Advisory = new Set(result.gaps.filter((g) => !g.blocking).map((g) => norm(g.spoken)));
      for (const g of result2.gaps) {
        if (!g.blocking && r1Advisory.has(norm(g.spoken))) l2.push(`advisory repeated in round 2: "${g.spoken}"`);
      }
      if (l2.length === 0) round2Ok += 1;
      console.log(`${l2.length === 0 ? '✓' : '✗'} ${fixture.name} round 2 (${ms2} ms)`);
      for (const l of l2) console.log(`    ${l}`);
    }
  }

  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0;
  const max = times.length ? Math.max(...times) : 0;
  const pct = (a: number, b: number) => (b === 0 ? '100' : ((100 * a) / b).toFixed(0));

  console.log('\n--- totals ---');
  console.log(`scenario correct      ${scenarioOk}/${fixtures.length}   (target ${fixtures.length}/${fixtures.length})`);
  console.log(`mandatory fields      ${pct(mandatoryOk, mandatoryTotal)}%   (target 100%)`);
  console.log(`names                 ${pct(namesOk, namesTotal)}%   (target 90%+)`);
  console.log(`SOP misses caught     ${missesCaught}/${missesTotal}   (target ${Math.max(missesTotal - 1, 0)}/${missesTotal})`);
  console.log(`optional-field gaps   ${optionalViolations}   (target 0)`);
  console.log(`allClear correct      ${allClearOk}/${fixtures.length}`);
  if (round2Total) console.log(`round 2 correct       ${round2Ok}/${round2Total}`);
  console.log(`response time         avg ${avg} ms, max ${max} ms   (target < 8000 ms)`);
}

main().catch((err) => {
  console.error('eval crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
