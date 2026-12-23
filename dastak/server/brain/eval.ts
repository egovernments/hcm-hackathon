/**
 * npm run eval:brain - runs fixtures H1-H15 against the real API and scores:
 *
 *   scenario correct        target all fixtures
 *   mandatory fields        target 100% (head name + member count)
 *   names                   target 90%+
 *   SOP misses caught       target all but one
 *   per-child lines         delivery status / product / reasons as scripted
 *   optional-field gaps     target 0
 *   response time           target < 8s per visit
 *
 * Needs ANTHROPIC_API_KEY (environment or dastak/.env). Exits 2 with a plain
 * message when it is missing - it never prints the key or any part of it.
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseVisit } from './index';
import { anthropicApiKey, brainModel } from './env';
import { hasNonLatin } from './latin';
import { setTimingSink, type RoundTiming } from './timing';

interface ExpectedMiss {
  keywords: string[];
  blocking: boolean;
}

interface ExpectedDelivery {
  name: string;
  status: string;
  product?: string;
  referralReason?: string;
  recipientName?: string;
  refusalReasonContains?: string[];
}

interface ExpectedEligibility {
  name: string;
  sick?: boolean | null;
  fever?: boolean | null;
}

interface Expected {
  scenarioId: string;
  hcmOutcome: string;
  headName: string;
  memberCount: number;
  names: string[];
  allClear: boolean;
  misses: ExpectedMiss[];
  /** The exact blocking lines, when the whole list matters. */
  mustFix?: string[];
  deliveries?: ExpectedDelivery[];
  eligibility?: ExpectedEligibility[];
  /** Children who must have no delivery line: at home, no outcome said. */
  noDelivery?: string[];
  /** Words that must not be in any line the worker hears. */
  notSpoken?: string[];
  /** Lines the worker must hear, word for word. */
  spoken?: string[];
}

interface Fixture {
  name: string;
  description: string;
  capture: VisitCapture;
  /** A synthetic photo, as SVG, for a case no filmed frame covers. */
  drawnFrame?: string[];
  expected: Expected;
  round2?: {
    transcript: string;
    expected: Partial<Expected>;
  };
}

const OPTIONAL_FIELD_WORDS = /gender|phone|mobile number|date of birth|\bdob\b|address|id number/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function nameMatches(expected: string, result: VisitResult): boolean {
  const want = norm(expected);
  const pool = [result.household.headName, ...result.individuals.map((p) => p.name)].map(norm);
  return pool.some((have) => have.includes(want) || (want.length > 2 && want.includes(have) && have.length > 2));
}

/** Index of the individual whose name matches; empty names never match. */
function individualIndexFor(name: string, result: VisitResult): number {
  const want = norm(name);
  return result.individuals.findIndex((p) => {
    const have = norm(p.name);
    if (!have || !want) return false;
    return have.includes(want) || (want.length > 2 && have.length > 2 && want.includes(have));
  });
}

/** The delivery line for the child whose name matches, or undefined. */
function lineFor(name: string, result: VisitResult) {
  const index = individualIndexFor(name, result);
  if (index < 0) return undefined;
  return result.delivery.find((d) => d.individualIndex === index);
}

function eligibilityFor(name: string, result: VisitResult) {
  const index = individualIndexFor(name, result);
  if (index < 0) return undefined;
  return result.eligibility.find((e) => e.individualIndex === index);
}

/** Checks shared by round 1 and round 2. Returns failure lines. */
function checkExpectations(e: Partial<Expected>, result: VisitResult): string[] {
  const lines: string[] = [];

  if (e.allClear !== undefined && result.allClear !== e.allClear) {
    lines.push(`allClear: got ${result.allClear}, want ${e.allClear}`);
  }

  const blocking = result.gaps.filter((g) => g.blocking).map((g) => g.spoken);
  if (e.mustFix && JSON.stringify(blocking) !== JSON.stringify(e.mustFix)) {
    lines.push(`must fix: got ${JSON.stringify(blocking)}, want ${JSON.stringify(e.mustFix)}`);
  }

  for (const d of e.deliveries ?? []) {
    const line = lineFor(d.name, result);
    if (!line) {
      lines.push(`no delivery line for ${d.name}`);
      continue;
    }
    if (line.status !== d.status) lines.push(`${d.name}: status ${line.status}, want ${d.status}`);
    if (d.product && norm(line.product) !== norm(d.product)) {
      lines.push(`${d.name}: product "${line.product}", want "${d.product}"`);
    }
    if (d.referralReason && line.referralReason !== d.referralReason) {
      lines.push(`${d.name}: referralReason ${line.referralReason ?? 'none'}, want ${d.referralReason}`);
    }
    if (d.recipientName && !norm(line.recipientName ?? '').includes(norm(d.recipientName))) {
      lines.push(`${d.name}: recipientName "${line.recipientName ?? ''}", want ~"${d.recipientName}"`);
    }
    if (d.refusalReasonContains) {
      const got = norm(line.refusalReason ?? '');
      if (!d.refusalReasonContains.some((k) => got.includes(norm(k)))) {
        lines.push(`${d.name}: refusalReason "${line.refusalReason ?? ''}" matches none of [${d.refusalReasonContains.join(', ')}]`);
      }
    }
  }

  for (const name of e.noDelivery ?? []) {
    const line = lineFor(name, result);
    if (line) lines.push(`${name}: delivery line ${line.status}, want none`);
  }

  const heard = [result.summarySpoken, ...result.gaps.map((g) => g.spoken)].join(' | ');
  for (const words of e.notSpoken ?? []) {
    if (norm(heard).includes(norm(words))) lines.push(`spoken: "${words}" must not be said`);
  }
  for (const line of e.spoken ?? []) {
    if (!result.gaps.some((g) => g.spoken === line)) lines.push(`spoken: "${line}" not said`);
  }
  // Names go to HCM and the earphone: Latin letters only, whatever the transcript's script.
  const written = [
    result.household.headName,
    ...result.individuals.map((p) => p.name),
    ...result.delivery.map((d) => d.recipientName ?? ''),
    heard,
  ].join(' ');
  if (hasNonLatin(written)) lines.push('a name or spoken line holds non-Latin letters');

  for (const el of e.eligibility ?? []) {
    const got = eligibilityFor(el.name, result);
    if (!got) {
      lines.push(`no eligibility entry for ${el.name}`);
      continue;
    }
    if (el.sick !== undefined && got.sick !== el.sick) lines.push(`${el.name}: sick ${got.sick}, want ${el.sick}`);
    if (el.fever !== undefined && got.fever !== el.fever) lines.push(`${el.name}: fever ${got.fever}, want ${el.fever}`);
  }

  return lines;
}

function loadFixtures(dir: string): Fixture[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Fixture);
}

/** Frames land later; pick up frames/<fixture>-*.jpg when they exist. */
async function attachFrames(fixture: Fixture, dir: string): Promise<void> {
  if (fixture.drawnFrame) {
    const jpeg = await sharp(Buffer.from(fixture.drawnFrame.join(''))).jpeg().toBuffer();
    fixture.capture.frames = [jpeg.toString('base64')];
  }
  const framesDir = path.join(dir, 'frames');
  if (!fs.existsSync(framesDir)) return;
  const frames = fs
    .readdirSync(framesDir)
    .filter((f) => f.startsWith(`${fixture.name}-`) && f.endsWith('.jpg'))
    .sort()
    .map((f) => fs.readFileSync(path.join(framesDir, f)).toString('base64'));
  if (frames.length) fixture.capture.frames = frames;
}

function avgOf(values: number[]): number {
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
}

/** One line of the split for one round: milliseconds and token counts only. */
function splitLine(t: RoundTiming | undefined): string {
  if (!t) return '';
  const c = t.call;
  return (
    `    split: prep ${t.imagePrepMs} ms (${t.frames} frames) | call ${t.callMs} ms ` +
    `(first token ${c.firstTokenMs ?? '-'} ms, first text ${c.firstTextMs ?? '-'} ms, attempts ${t.attempts}) | ` +
    `rules ${t.rulesMs} ms | tokens in ${c.inputTokens ?? '-'} cache-read ${c.cacheReadTokens ?? '-'} ` +
    `cache-write ${c.cacheWriteTokens ?? '-'} out ${c.outputTokens ?? '-'} | ${c.model ?? '-'}`
  );
}

function splitTotals(label: string, rounds: RoundTiming[]): void {
  if (!rounds.length) return;
  const col = (pick: (t: RoundTiming) => number | undefined): string => {
    const values = rounds.map(pick).filter((v): v is number => v !== undefined);
    return `avg ${avgOf(values)} / max ${values.length ? Math.max(...values) : 0}`;
  };
  console.log(`${label} (${rounds.length} calls, ms)`);
  console.log(`  total               ${col((t) => t.totalMs)}`);
  console.log(`  image prep          ${col((t) => t.imagePrepMs)}`);
  console.log(`  Claude call         ${col((t) => t.callMs)}`);
  console.log(`    to first token    ${col((t) => t.call.firstTokenMs)}`);
  console.log(`    to first text     ${col((t) => t.call.firstTextMs)}`);
  console.log(`  rule code           ${col((t) => t.rulesMs)}`);
  console.log(
    `  tokens              in avg ${avgOf(rounds.map((t) => t.call.inputTokens ?? 0))}, ` +
      `cache-read avg ${avgOf(rounds.map((t) => t.call.cacheReadTokens ?? 0))}, ` +
      `out avg ${avgOf(rounds.map((t) => t.call.outputTokens ?? 0))}`,
  );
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
  let outcomeOk = 0;
  let mandatoryOk = 0;
  let mandatoryTotal = 0;
  let namesOk = 0;
  let namesTotal = 0;
  let missesCaught = 0;
  let missesTotal = 0;
  let lineChecksFailed = 0;
  let optionalViolations = 0;
  let round2Ok = 0;
  let round2Total = 0;
  const times: number[] = [];
  const times2: number[] = [];
  const split1: RoundTiming[] = [];
  const split2: RoundTiming[] = [];
  let lastTiming: RoundTiming | undefined;
  setTimingSink((t) => {
    lastTiming = t;
  });

  for (const fixture of fixtures) {
    await attachFrames(fixture, dir);
    const t0 = Date.now();
    lastTiming = undefined;
    let result: VisitResult;
    try {
      result = await analyseVisit(fixture.capture);
    } catch (err) {
      console.log(`✗ ${fixture.name}: call failed - ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const ms = Date.now() - t0;
    times.push(ms);
    const timing1 = lastTiming as RoundTiming | undefined;
    if (timing1) split1.push(timing1);

    const e = fixture.expected;
    const lines: string[] = [];

    const sOk = result.scenario.id === e.scenarioId;
    scenarioOk += sOk ? 1 : 0;
    if (!sOk) lines.push(`scenario: got ${result.scenario.id}, want ${e.scenarioId}`);

    if (result.hcmOutcome === e.hcmOutcome) outcomeOk += 1;
    else lines.push(`hcmOutcome: got ${result.hcmOutcome}, want ${e.hcmOutcome}`);

    mandatoryTotal += 2;
    if (norm(result.household.headName).includes(norm(e.headName))) mandatoryOk += 1;
    else lines.push(`headName: got "${result.household.headName}", want ~"${e.headName}"`);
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

    const shared = checkExpectations(e, result);
    lineChecksFailed += shared.length;
    lines.push(...shared);

    const optional = result.gaps.filter((g) => OPTIONAL_FIELD_WORDS.test(g.spoken));
    optionalViolations += optional.length;
    for (const g of optional) lines.push(`optional-field gap: "${g.spoken}"`);

    console.log(`${lines.length === 0 ? '✓' : '✗'} ${fixture.name} (${ms} ms)`);
    for (const l of lines) console.log(`    ${l}`);
    console.log(splitLine(timing1));

    if (fixture.round2) {
      round2Total += 1;
      const capture2: VisitCapture = {
        ...fixture.capture,
        visitId: `${fixture.capture.visitId}-r2`,
        round: fixture.capture.round + 1,
        // The phone sends the whole visit so far, not only the new speech.
        transcript: `${fixture.capture.transcript} ${fixture.round2.transcript}`,
        frames: [],
      };
      const t1 = Date.now();
      lastTiming = undefined;
      const result2 = await analyseVisit(capture2, result);
      const ms2 = Date.now() - t1;
      times2.push(ms2);
      const timing2 = lastTiming as RoundTiming | undefined;
      if (timing2) split2.push(timing2);
      const l2 = checkExpectations(fixture.round2.expected, result2);
      // Round 2 reads the next reminders, never one already read.
      const reminders = (r: VisitResult) =>
        r.gaps.filter((g) => !g.blocking && g.priority > 1).map((g) => g.spoken);
      const again = reminders(result2).filter((line) => reminders(result).includes(line));
      if (again.length) l2.push(`reminders spoken again in round 2: ${again.length}`);
      if (l2.length === 0) round2Ok += 1;
      console.log(`${l2.length === 0 ? '✓' : '✗'} ${fixture.name} round 2 (${ms2} ms)`);
      for (const l of l2) console.log(`    ${l}`);
      console.log(splitLine(timing2));
    }
  }

  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0;
  const max = times.length ? Math.max(...times) : 0;
  const pct = (a: number, b: number) => (b === 0 ? '100' : ((100 * a) / b).toFixed(0));

  console.log('\n--- totals ---');
  console.log(`scenario correct      ${scenarioOk}/${fixtures.length}   (target ${fixtures.length}/${fixtures.length})`);
  console.log(`hcmOutcome correct    ${outcomeOk}/${fixtures.length}`);
  console.log(`mandatory fields      ${pct(mandatoryOk, mandatoryTotal)}%   (target 100%)`);
  console.log(`names                 ${pct(namesOk, namesTotal)}%   (target 90%+)`);
  console.log(`SOP misses caught     ${missesCaught}/${missesTotal}   (target ${Math.max(missesTotal - 1, 0)}/${missesTotal})`);
  console.log(`per-child line fails  ${lineChecksFailed}   (target 0)`);
  console.log(`optional-field gaps   ${optionalViolations}   (target 0)`);
  if (round2Total) console.log(`round 2 correct       ${round2Ok}/${round2Total}`);
  console.log(`response time         avg ${avg} ms, max ${max} ms   (target < 8000 ms)`);
  if (times2.length) {
    console.log(`round 2 response time avg ${avgOf(times2)} ms, max ${Math.max(...times2)} ms`);
  }

  console.log('\n--- where the time goes ---');
  splitTotals('round 1', split1);
  splitTotals('round 2', split2);
}

main().catch((err) => {
  console.error('eval crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
