/**
 * npm run eval:brain - runs the fixtures against the real API and scores them.
 *
 *   npm run eval:brain              the mode the tenant config sets (brain.verify)
 *   npm run eval:brain -- --single  one thorough call per round
 *   npm run eval:brain -- --verify  fast and thorough together: the fast answer
 *                                   is scored and timed (it is what the worker
 *                                   hears), and every round where the thorough
 *                                   one disagrees on blocking gaps is listed
 *
 * Scores:
 *
 *   scenario correct        target 11/11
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
import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseRound, callClaude } from './analyse';
import { loadBrainConfig } from './config';
import { anthropicApiKey, engineFor } from './env';
import { safeFallbackResult } from './rules';
import { setTimingSink, type RoundTiming } from './timing';
import { missedBlockers, startBothEngines } from './verify';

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
}

interface Fixture {
  name: string;
  description: string;
  capture: VisitCapture;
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

/** Everything the eval counts for one engine's answers. */
class Score {
  fixtures = 0;
  failed = 0;
  scenarioOk = 0;
  outcomeOk = 0;
  mandatoryOk = 0;
  mandatoryTotal = 0;
  namesOk = 0;
  namesTotal = 0;
  missesCaught = 0;
  missesTotal = 0;
  lineChecksFailed = 0;
  optionalViolations = 0;
  round2Ok = 0;
  round2Total = 0;

  /** Round 1 of a fixture. Returns the failure lines. */
  round1(fixture: Fixture, result: VisitResult): string[] {
    const e = fixture.expected;
    const lines: string[] = [];
    this.fixtures += 1;

    if (result.scenario.id === e.scenarioId) this.scenarioOk += 1;
    else lines.push(`scenario: got ${result.scenario.id}, want ${e.scenarioId}`);

    if (result.hcmOutcome === e.hcmOutcome) this.outcomeOk += 1;
    else lines.push(`hcmOutcome: got ${result.hcmOutcome}, want ${e.hcmOutcome}`);

    this.mandatoryTotal += 2;
    if (norm(result.household.headName).includes(norm(e.headName))) this.mandatoryOk += 1;
    else lines.push(`headName: got "${result.household.headName}", want ~"${e.headName}"`);
    if (result.household.memberCount === e.memberCount) this.mandatoryOk += 1;
    else lines.push(`memberCount: got ${result.household.memberCount}, want ${e.memberCount}`);

    for (const name of e.names) {
      this.namesTotal += 1;
      if (nameMatches(name, result)) this.namesOk += 1;
      else lines.push(`name missing: ${name}`);
    }

    for (const miss of e.misses) {
      this.missesTotal += 1;
      const hit = result.gaps.find((g) => miss.keywords.some((k) => norm(g.spoken).includes(norm(k))));
      if (hit && hit.blocking === miss.blocking) this.missesCaught += 1;
      else if (hit) lines.push(`miss caught but blocking=${hit.blocking}, want ${miss.blocking}: [${miss.keywords[0]}]`);
      else lines.push(`miss NOT caught: [${miss.keywords.join(', ')}]`);
    }

    const shared = checkExpectations(e, result);
    this.lineChecksFailed += shared.length;
    lines.push(...shared);

    const optional = result.gaps.filter((g) => OPTIONAL_FIELD_WORDS.test(g.spoken));
    this.optionalViolations += optional.length;
    for (const g of optional) lines.push(`optional-field gap: "${g.spoken}"`);

    if (lines.length) this.failed += 1;
    return lines;
  }

  round2(fixture: Fixture, first: VisitResult, second: VisitResult): string[] {
    this.round2Total += 1;
    const lines = checkExpectations(fixture.round2!.expected, second);
    const reminded = first.gaps.some((g) => g.spoken === 'Reminders:');
    if (reminded && second.gaps.some((g) => g.spoken === 'Reminders:')) {
      lines.push('reminders spoken again in round 2');
    }
    if (lines.length === 0) this.round2Ok += 1;
    return lines;
  }

  print(label: string): void {
    const pct = (a: number, b: number) => (b === 0 ? '100' : ((100 * a) / b).toFixed(0));
    const n = this.fixtures;
    console.log(`\n--- totals: ${label} ---`);
    console.log(`fixtures all correct  ${n - this.failed}/${n}   (target ${n}/${n})`);
    console.log(`scenario correct      ${this.scenarioOk}/${n}   (target ${n}/${n})`);
    console.log(`hcmOutcome correct    ${this.outcomeOk}/${n}`);
    console.log(`mandatory fields      ${pct(this.mandatoryOk, this.mandatoryTotal)}%   (target 100%)`);
    console.log(`names                 ${pct(this.namesOk, this.namesTotal)}%   (target 90%+)`);
    console.log(`SOP misses caught     ${this.missesCaught}/${this.missesTotal}   (target ${Math.max(this.missesTotal - 1, 0)}/${this.missesTotal})`);
    console.log(`per-child line fails  ${this.lineChecksFailed}   (target 0)`);
    console.log(`optional-field gaps   ${this.optionalViolations}   (target 0)`);
    if (this.round2Total) console.log(`round 2 correct       ${this.round2Ok}/${this.round2Total}`);
  }
}

async function main(): Promise<void> {
  if (!anthropicApiKey()) {
    console.error('eval not run: ANTHROPIC_API_KEY is not set (environment or dastak/.env).');
    process.exit(2);
  }

  const config = loadBrainConfig();
  const verify = process.argv.includes('--verify')
    ? true
    : process.argv.includes('--single')
      ? false
      : config.brain.verify;
  const thoroughEngine = engineFor('thorough', config);
  const fastEngine = engineFor('fast', config);
  const describe = (e: typeof thoroughEngine) => `${e.model} (thinking ${e.thinking})`;

  const fixturesDir = path.join(__dirname, 'fixtures');
  const srcFixturesDir = path.resolve(__dirname, '..', '..', '..', 'server', 'brain', 'fixtures');
  const dir = fs.existsSync(fixturesDir) ? fixturesDir : srcFixturesDir;
  const fixtures = loadFixtures(dir);

  console.log(
    verify
      ? `brain eval - two engines: fast ${describe(fastEngine)}, thorough ${describe(thoroughEngine)}, ${fixtures.length} fixtures\n`
      : `brain eval - one engine: ${describe(thoroughEngine)}, ${fixtures.length} fixtures\n`,
  );

  /** The engine whose answer the worker hears, and so the one that is scored. */
  const heard = verify ? 'fast' : 'thorough';
  const score = new Score();
  const shadowScore = new Score();
  const times: number[] = [];
  const times2: number[] = [];
  const splits = new Map<string, RoundTiming[]>();
  const latest = new Map<string, RoundTiming>();
  setTimingSink((t) => {
    latest.set(t.engine, t);
    const key = `${t.engine} round ${t.round > 1 ? '2' : '1'}`;
    splits.set(key, [...(splits.get(key) ?? []), t]);
  });

  let rounds = 0;
  let bothUsable = 0;
  const disagreements: string[] = [];
  let wouldRefuse = 0;
  let thoroughFailed = 0;

  interface Ran {
    result: VisitResult;
    ms: number;
    /** The thorough answer, in two-engine mode. */
    thorough?: VisitResult;
  }

  /** One round as the server would run it; in two-engine mode both answers. */
  async function runRound(
    capture: VisitCapture,
    previous?: VisitResult,
    thoroughPrevious?: VisitResult,
  ): Promise<Ran> {
    const t0 = Date.now();
    if (!verify) {
      const outcome = await analyseRound(capture, previous, callClaude, thoroughEngine);
      const ms = Date.now() - t0;
      return { result: outcome.usable ? outcome.result : safeFallbackResult(capture, config), ms };
    }
    const both = startBothEngines(capture, previous, config, callClaude, thoroughPrevious ?? previous);
    const fast = await both.fast;
    const ms = Date.now() - t0;
    const thorough = await both.thorough;
    return {
      result: fast.usable ? fast.result : safeFallbackResult(capture, config),
      ms,
      ...(thorough.usable ? { thorough: thorough.result } : {}),
    };
  }

  /** Where the two engines differ on what blocks filing. */
  function compare(label: string, ran: Ran): void {
    if (!verify) return;
    rounds += 1;
    if (!ran.thorough) {
      thoroughFailed += 1;
      return;
    }
    bothUsable += 1;
    const onlyThorough = missedBlockers(ran.result, ran.thorough, config);
    const onlyFast = missedBlockers(ran.thorough, ran.result, config);
    if (!onlyThorough.length && !onlyFast.length) return;
    const refuses = ran.result.allClear && onlyThorough.length > 0;
    if (refuses) wouldRefuse += 1;
    disagreements.push(
      `${label}: thorough only ${JSON.stringify(onlyThorough)}, fast only ${JSON.stringify(onlyFast)}` +
        (refuses ? '  -> confirm would be refused' : ''),
    );
  }

  for (const fixture of fixtures) {
    attachFrames(fixture, dir);
    let first: Ran;
    try {
      first = await runRound(fixture.capture);
    } catch (err) {
      console.log(`✗ ${fixture.name}: call failed - ${err instanceof Error ? err.message : err}`);
      continue;
    }
    times.push(first.ms);

    const lines = score.round1(fixture, first.result);
    console.log(`${lines.length === 0 ? '✓' : '✗'} ${fixture.name} (${first.ms} ms)`);
    for (const l of lines) console.log(`    ${l}`);
    console.log(splitLine(latest.get(heard)));
    if (first.thorough) {
      const shadow = shadowScore.round1(fixture, first.thorough);
      for (const l of shadow) console.log(`    thorough: ${l}`);
    }
    compare(fixture.name, first);

    if (fixture.round2) {
      const capture2: VisitCapture = {
        ...fixture.capture,
        visitId: `${fixture.capture.visitId}-r2`,
        round: fixture.capture.round + 1,
        // The phone sends the whole visit so far, not only the new speech.
        transcript: `${fixture.capture.transcript} ${fixture.round2.transcript}`,
        frames: [],
      };
      const second = await runRound(capture2, first.result, first.thorough);
      times2.push(second.ms);
      const l2 = score.round2(fixture, first.result, second.result);
      console.log(`${l2.length === 0 ? '✓' : '✗'} ${fixture.name} round 2 (${second.ms} ms)`);
      for (const l of l2) console.log(`    ${l}`);
      console.log(splitLine(latest.get(heard)));
      if (first.thorough && second.thorough) {
        const shadow = shadowScore.round2(fixture, first.thorough, second.thorough);
        for (const l of shadow) console.log(`    thorough: ${l}`);
      }
      compare(`${fixture.name} round 2`, second);
    }
  }

  score.print(verify ? `fast engine (what the worker hears), ${fastEngine.model}` : thoroughEngine.model);
  console.log(
    `response time         avg ${avgOf(times)} ms, max ${times.length ? Math.max(...times) : 0} ms   (target < ${verify ? 3000 : 8000} ms)`,
  );
  if (times2.length) {
    console.log(`round 2 response time avg ${avgOf(times2)} ms, max ${Math.max(...times2)} ms`);
  }

  if (verify) {
    shadowScore.print(`thorough engine, same run, ${thoroughEngine.model}`);
    console.log('\n--- fast against thorough ---');
    console.log(`rounds                          ${rounds}`);
    console.log(`thorough failed                 ${thoroughFailed}   (these visits would be filed unverified)`);
    console.log(`disagree on blocking gaps       ${disagreements.length}/${bothUsable}`);
    console.log(`confirm would be refused        ${wouldRefuse}/${bothUsable}`);
    for (const line of disagreements) console.log(`  ${line}`);
  }

  console.log('\n--- where the time goes ---');
  for (const key of [...splits.keys()].sort()) splitTotals(key, splits.get(key)!);
}

main().catch((err) => {
  console.error('eval crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
