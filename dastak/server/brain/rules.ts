/**
 * Turns the facts Claude reports into the wire VisitResult.
 *
 * The model says what happened; code decides the gaps and builds every spoken
 * line from the fixed wording in the SOP file:
 *
 *  - blocking is only a missing mandatory voice field, or a missed SOP step
 *    the SOP file marks ifMissed "blocking";
 *  - optional fields (DOB, gender, phone, address lines) never produce a gap;
 *  - fewer names than members is itself blocking;
 *  - a child under five who is at home and whose fever is unknown is blocking,
 *    and the line asks only for what is missing;
 *  - a child under five with no dose, refusal, referral or absence said is
 *    blocking, and absent needs the transcript's word for it (merge.ts); a
 *    sick or feverish child gets the referral line instead, never a dose line;
 *  - round 2+ can only supply facts, never take them back (merge.ts);
 *  - a step about a given dose is never listed when no child was dosed, and
 *    confirm refuses a result that lists one as covered;
 *  - no dose instruction is spoken in a household with a sick child;
 *  - a sick child who was dosed blocks until a referral is recorded;
 *  - one thing at a time (#314): "N things to fix." and the first two
 *    "Must fix:" lines; with nothing to fix, "Reminders:" and the first two
 *    reminders still open, read again each round until the brain finds them
 *    covered; "All good" only when neither is left;
 *  - allClear is true exactly when nothing blocking remains.
 */

import type { DeliveryLine, Gap, VisitCapture, VisitResult } from '../../contracts';
import { sickChildrenDosed, type Breach } from './breach';
import type { BrainSopScenario, BrainTenantConfig, SopStep } from './config';
import { feverNeeded, feverUnknown, mergeWithPrevious, openSteps, stepSupplied } from './merge';
import type { RawModelResult, RawSopCheck } from './schema';
import {
  allGoodSummary,
  capitalise,
  fill,
  fixCountLine,
  joinNames,
  numberWord,
  ordinalWord,
  pronouns,
  safeName,
} from './wording';

/** Must-fix lines read per "Dastak done"; the rest wait until these are fixed. */
const MAX_MUST_FIX = 2;
/** Reminders read per "Dastak done", once nothing must be fixed. */
const MAX_REMINDERS = 2;

/**
 * The phone passes this back as `previous`; the extra fields ride along.
 * `remindersHeard`: every reminder line read at this door at least once.
 * `remindersOpen`: every reminder not yet acted on, in the order they are
 * read, so "Dastak confirm" can read the ones never heard before saving.
 * `mustFixOpen`: every must-fix line, so confirm refuses on the ones not yet read.
 */
export type BrainResult = VisitResult & {
  remindersHeard?: string[];
  remindersOpen?: string[];
  /** Every must-fix line still open, read two at a time. */
  mustFixOpen?: string[];
};

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Who the household's children are, and which of them are sick or dosed. */
function childFacts(raw: RawModelResult, config: BrainTenantConfig) {
  const under = config.campaign.ageMandatoryUnderYears;
  const children = new Set<number>(
    [...raw.delivery, ...raw.eligibility].map((line) => line.individualIndex),
  );
  raw.individuals.forEach((p, i) => {
    if (p.ageYears !== null && p.ageYears < under) children.add(i);
  });
  const sick = new Set<number>([
    ...raw.eligibility.filter((e) => e.sick || e.fever).map((e) => e.individualIndex),
    ...raw.delivery.filter((d) => d.status === 'referred').map((d) => d.individualIndex),
  ]);
  const dosed = new Set<number>(
    raw.delivery.filter((d) => d.status === 'delivered').map((d) => d.individualIndex),
  );
  return { children: [...children].sort((a, b) => a - b), sick, dosed };
}

type ChildFacts = ReturnType<typeof childFacts>;

interface StepReport {
  step: SopStep;
  kind: 'action' | 'message';
  status: RawSopCheck['status'];
  /** Recorded, but the breach line says it instead. */
  silent?: boolean;
}

/**
 * The chosen scenario's reported steps in SOP file order. Steps left open last
 * round stay open until supplied. When a sick child was dosed, the hold-dose
 * step is recorded as missed, and the referral step follows the referral.
 */
function stepReports(
  raw: RawModelResult,
  config: BrainTenantConfig,
  scenario: BrainSopScenario | undefined,
  facts: ChildFacts,
  open: SopStep[],
  transcript: string,
  breaches: Breach[],
): StepReport[] {
  const reported = new Map(raw.sop.map((s) => [s.id, s.status]));
  const stillOpen = new Set(open.map((s) => s.id));
  const breached = new Set(breaches.map((b) => b.line.individualIndex));
  const otherSick = [...facts.sick].some((i) => !breached.has(i));
  const allReferred = breaches.every((b) => b.referred);

  return config.sopScenarios.flatMap((s) =>
    [
      ...s.requiredActions.map((step) => ({ step, kind: 'action' as const })),
      ...s.messages.map((step) => ({ step, kind: 'message' as const })),
    ].flatMap(({ step, kind }) => {
      // "Dose given, watched" cannot stand beside a child who is absent,
      // refused or not yet dosed: with no dose, the step is not part of the visit.
      if (step.speakOnlyIf === 'dose_given' && !facts.dosed.size) return [];
      if (breaches.length && step.whenSickChildDosed) {
        return [{ step, kind, status: 'missed' as const, silent: true }];
      }
      if (breaches.length && step.needs === 'referral' && !otherSick) {
        const status = allReferred ? ('covered' as const) : ('missed' as const);
        return [{ step, kind, status, silent: true }];
      }
      if (stillOpen.has(step.id)) {
        const status = stepSupplied(step, raw, transcript) ? 'covered' : 'missed';
        return [{ step, kind, status: status as RawSopCheck['status'] }];
      }
      const status = s.id === scenario?.id ? reported.get(step.id) : undefined;
      if (status && step.needs === 'eligibility') {
        // Decided from the recorded answers, not from the model's reading of the step.
        const unknown = feverUnknown(raw, facts.children).length > 0;
        return [{ step, kind, status: unknown ? ('missed' as const) : ('covered' as const) }];
      }
      return status ? [{ step, kind, status }] : [];
    }),
  );
}

function sopLine(step: SopStep, raw: RawModelResult, facts: ChildFacts, template = step.spoken): string {
  const about =
    step.about === 'sick'
      ? [...facts.sick]
      : step.about === 'dosed' && facts.dosed.size
        ? [...facts.dosed]
        : facts.children;
  return fill(template, { child: joinNames(about.map((i) => raw.individuals[i]?.name ?? '')) });
}

/** A blocking line as the worker hears it: the SOP file's `mustFix` template. */
function mustFix(config: BrainTenantConfig, line: string): string {
  return fill(config.lines.summary.mustFix.spoken, { line });
}

function sopGaps(
  reports: StepReport[],
  raw: RawModelResult,
  facts: ChildFacts,
  config: BrainTenantConfig,
): Gap[] {
  return reports.flatMap(({ step, status, silent }) => {
    // The fever question has its own lines, per child (feverGaps).
    if (silent || step.needs === 'eligibility') return [];
    const blocking = step.ifMissed === 'blocking';
    // A partly done advisory step is silent unless the SOP file gives it a line of its own.
    const partial = status === 'partial' && !blocking;
    if (status === 'covered' || (partial && !step.partialSpoken)) return [];
    if (step.speakOnlyIf && facts.sick.size) return [];
    if (step.speakOnlyIf === 'dose_given' && !facts.dosed.size) return [];
    const line = sopLine(step, raw, facts, partial ? step.partialSpoken : step.spoken);
    return [
      {
        type: 'sop' as const,
        blocking,
        priority: blocking ? (1 as const) : (3 as const),
        spoken: blocking ? mustFix(config, line) : capitalise(line),
      },
    ];
  });
}

/**
 * The blocking lines for children whose fever is unknown, asking only for what
 * is missing: "well or fever" when neither was answered, fever alone when the
 * child is known to be well or sick.
 */
function feverLines(
  who: number[],
  individuals: Array<{ name?: string }>,
  eligibility: Array<{ individualIndex: number; sick?: boolean | null }>,
  config: BrainTenantConfig,
): string[] {
  const wellKnown = (i: number) =>
    eligibility.some((e) => e.individualIndex === i && typeof e.sick === 'boolean');
  const both = config.sopScenarios
    .flatMap((s) => s.requiredActions)
    .find((step) => step.needs === 'eligibility');
  const names = (list: number[]) => joinNames(list.map((i) => individuals[i]?.name ?? ''));
  const feverOnly = who.filter((i) => wellKnown(i) || !both);
  const neither = who.filter((i) => !feverOnly.includes(i));
  return [
    ...(neither.length && both ? [fill(both.spoken, { child: names(neither) })] : []),
    ...(feverOnly.length ? [fill(config.lines.fields.fever.spoken, { child: names(feverOnly) })] : []),
  ].map((line) => mustFix(config, line));
}

function feverGaps(
  reports: StepReport[],
  raw: RawModelResult,
  facts: ChildFacts,
  config: BrainTenantConfig,
): Gap[] {
  const unknown = feverUnknown(raw, facts.children);
  // A step left open last round closes only on the words that answered it.
  const stepOpen = reports.some((r) => r.step.needs === 'eligibility' && r.status !== 'covered');
  const who = unknown.length ? unknown : stepOpen ? feverNeeded(raw, facts.children) : [];
  return feverLines(who, raw.individuals, raw.eligibility, config).map((spoken) => ({
    type: 'sop' as const,
    blocking: true,
    priority: 1 as const,
    spoken,
  }));
}

/** One blocking line per dosed sick child whose referral is not yet recorded. */
function breachLines(
  breaches: Breach[],
  individuals: Array<{ name?: string; gender?: string | null }>,
  config: BrainTenantConfig,
): string[] {
  return breaches
    .filter((b) => !b.referred)
    .map(({ line, fever }) => {
      const child = individuals[line.individualIndex];
      const template = config.lines.breach[fever ? 'fever' : 'sick'].spoken;
      const values = {
        child: safeName(child?.name ?? '') || 'the child',
        them: pronouns(child?.gender).them,
      };
      return mustFix(config, capitalise(fill(template, values)));
    });
}

/** Wrong pack and count mismatch: heard before the SOP reminders. */
function deliveryChecks(raw: RawModelResult, config: BrainTenantConfig, facts: ChildFacts): string[] {
  const { eligibility, ageBands } = config.campaign;
  const months = (i: number) => {
    const years = raw.individuals[i]?.ageYears;
    return years === null || years === undefined ? null : Math.round(years * 12);
  };
  const inRange = (m: number | null) =>
    m !== null && m >= eligibility.minAgeMonths && m <= eligibility.maxAgeMonths;
  const lines: string[] = [];

  for (const line of raw.delivery) {
    const i = line.individualIndex;
    const age = months(i);
    const given = config.products.find((p) => norm(p.name) === norm(line.packGiven ?? ''));
    const band = ageBands.find((b) => age !== null && age >= b.minAgeMonths && age <= b.maxAgeMonths);
    const due = config.products.find((p) => p.ageBandId === band?.id);
    // "needs SPAQ 1" is a dose instruction, so never for a sick child.
    if (line.status !== 'delivered' || facts.sick.has(i) || !given || !due || given === due) continue;
    const { he } = pronouns(raw.individuals[i]?.gender);
    const template = config.lines.checks[he ? 'wrongPack' : 'wrongPackNoGender'].spoken;
    lines.push(
      capitalise(
        fill(template, {
          child: safeName(raw.individuals[i]?.name ?? '') || 'the child',
          months: String(age),
          he: he ?? '',
          product: due.name,
        }),
      ),
    );
  }

  const seen = raw.photos.dosesSeen;
  const dueCount = raw.delivery.filter(
    (d) =>
      inRange(months(d.individualIndex)) &&
      (d.status === 'delivered' || (d.status === 'not_due' && !facts.sick.has(d.individualIndex))),
  ).length;
  if (seen !== null && seen !== dueCount) {
    lines.push(
      fill(config.lines.checks.countMismatch.spoken, {
        children: `${dueCount} ${dueCount === 1 ? 'child' : 'children'}`,
        doses: `${seen} ${seen === 1 ? 'dose' : 'doses'}`,
      }),
    );
  }
  return lines;
}

/**
 * The blocking line for a household with fewer names than members, or null.
 * The confirm route applies this same rule.
 */
export function memberCountLine(
  memberCount: number,
  names: unknown[],
  config: BrainTenantConfig,
): string | null {
  const named = names.filter((n) => typeof n === 'string' && n.trim()).length;
  const missing = memberCount - named;
  if (missing <= 0) return null;
  const f = config.lines.fields;
  const line =
    missing === 1
      ? fill(f.name.spoken, { ordinal: ordinalWord(named + 1) })
      : fill(f.names.spoken, { count: numberWord(missing) });
  return mustFix(config, line);
}

/**
 * True when the SOP list contradicts the delivery lines: a step about a given
 * dose is marked covered, and no child was dosed.
 */
export function sopContradictsDelivery(
  result: Pick<VisitResult, 'sop' | 'delivery'>,
  config: BrainTenantConfig,
): boolean {
  const delivery = Array.isArray(result.delivery) ? result.delivery : [];
  if (delivery.some((d) => d?.status === 'delivered')) return false;
  const doseSteps = new Set(
    config.sopScenarios
      .flatMap((s) => [...s.requiredActions, ...s.messages])
      .filter((step) => step.speakOnlyIf === 'dose_given')
      .map((step) => step.item),
  );
  const sop = Array.isArray(result.sop) ? result.sop : [];
  return sop.some((s) => s?.status === 'covered' && doseSteps.has(s.item));
}

/** Why a result may not be written to HCM, as lines for the earphone. */
export function filingBlockers(result: VisitResult, config: BrainTenantConfig): string[] {
  const gaps = Array.isArray(result.gaps) ? result.gaps : [];
  const lines = gaps.filter((g) => g?.blocking === true).map((g) => String(g.spoken ?? ''));
  // The must-fix lines not yet read wait their turn, but block all the same.
  const open = (result as BrainResult).mustFixOpen;
  if (Array.isArray(open)) lines.push(...open.filter((line): line is string => typeof line === 'string'));
  const count = memberCountLine(
    result.household.memberCount,
    result.individuals.map((p) => p?.name),
    config,
  );
  if (count) lines.push(count);
  // Not left to the gaps alone: every child under five needs an outcome.
  // A sick or feverish child is asked for the referral, never for the dose.
  const delivery = Array.isArray(result.delivery) ? result.delivery : [];
  const eligibility = Array.isArray(result.eligibility) ? result.eligibility : [];
  const isSick = (i: number) =>
    referralStep(config) !== undefined &&
    eligibility.some((e) => e?.individualIndex === i && (e.sick === true || e.fever === true));
  const sickWithout: number[] = [];
  result.individuals.forEach((person, i) => {
    const age = typeof person?.age === 'number' ? person.age : null;
    if (age === null || age >= config.campaign.ageMandatoryUnderYears) return;
    if (delivery.some((d) => d?.individualIndex === i)) return;
    if (isSick(i)) sickWithout.push(i);
    else lines.push(outcomeLine(person.name, config));
  });
  const referral = referralLine(sickWithout, result.individuals, config);
  if (referral) lines.push(referral);
  // Nor is a dose filed for a child whose fever was never answered.
  const unasked = delivery
    .filter((d) => d?.status === 'delivered')
    .map((d) => d.individualIndex)
    .filter((i) => !eligibility.some((e) => e?.individualIndex === i && typeof e.fever === 'boolean'));
  lines.push(...feverLines(unasked, result.individuals, eligibility, config));
  if (sopContradictsDelivery(result, config)) lines.push(config.lines.visit.notClear.spoken);
  lines.push(...breachLines(sickChildrenDosed(result), result.individuals, config));
  return [...new Set(lines)];
}

/** Missing mandatory voice fields, read straight off what was extracted. */
function fieldGaps(raw: RawModelResult, config: BrainTenantConfig, facts: ChildFacts): Gap[] {
  const f = config.lines.fields;
  const lines: string[] = [];

  if (raw.household.memberCount <= 0) lines.push(f.memberCount.spoken);
  if (
    raw.individuals.length > 0 &&
    !raw.household.headName.trim() &&
    !raw.individuals.some((p) => p.isHead && p.name.trim())
  ) {
    lines.push(f.headName.spoken);
  }
  for (const i of facts.children) {
    const child = raw.individuals[i]!;
    if (child.ageYears === null) {
      lines.push(fill(f.age.spoken, { child: safeName(child.name) || 'the child' }));
    }
  }

  const count = memberCountLine(
    raw.household.memberCount,
    raw.individuals.map((p) => p.name),
    config,
  );

  return [
    ...(count ? [count] : []),
    ...lines.map((line) => mustFix(config, line)),
  ].map((spoken) => ({ type: 'mandatory_field', blocking: true, priority: 1, spoken }));
}

/** The SOP step that records a referral, if the campaign has one. */
function referralStep(config: BrainTenantConfig): SopStep | undefined {
  return config.sopScenarios.flatMap((s) => s.requiredActions).find((step) => step.needs === 'referral');
}

/** The blocking referral line for these children, from the SOP file; null without such a step. */
function referralLine(
  who: number[],
  individuals: Array<{ name?: string }>,
  config: BrainTenantConfig,
): string | null {
  const step = referralStep(config);
  if (!step || !who.length) return null;
  const child = joinNames(who.map((i) => individuals[i]?.name ?? ''));
  return mustFix(config, fill(step.spoken, { child }));
}

/** The blocking line asking what happened with this child's dose. */
function outcomeLine(name: string | undefined, config: BrainTenantConfig): string {
  const child = safeName(name ?? '') || 'the child';
  return mustFix(config, fill(config.lines.fields.outcome.spoken, { child }));
}

/**
 * Children under five with no outcome yet: at home, and nothing said. A sick
 * or feverish child never hears the dose line: the referral must-fix covers
 * them, and is added here when the SOP list does not already hold it open.
 */
function outcomeGaps(
  raw: RawModelResult,
  config: BrainTenantConfig,
  facts: ChildFacts,
  reports: StepReport[],
): Gap[] {
  const decided = new Set(
    raw.delivery.filter((d) => d.status !== 'pending').map((d) => d.individualIndex),
  );
  const open = facts.children.filter((i) => !decided.has(i));
  const gap = (spoken: string): Gap => ({ type: 'delivery', blocking: true, priority: 1, spoken });
  const referralOpen = reports.some(
    (r) => r.step.needs === 'referral' && r.status !== 'covered' && !r.silent,
  );
  // With no referral step in the SOP, the dose line is all there is to ask with.
  const asSick = (i: number) => facts.sick.has(i) && referralStep(config) !== undefined;
  const sick = open.filter(asSick);
  const referral = referralOpen ? null : referralLine(sick, raw.individuals, config);
  return [
    ...open.filter((i) => !asSick(i)).map((i) => gap(outcomeLine(raw.individuals[i]?.name, config))),
    ...(referral ? [gap(referral)] : []),
  ];
}

function toDeliveryLines(raw: RawModelResult, config: BrainTenantConfig): DeliveryLine[] {
  return raw.delivery.flatMap((line) => {
    // Pending is not an outcome: the wire result has no line for that child,
    // and the blocking gap stands in its place.
    if (line.status === 'pending') return [];
    // Normalise the product to the configured name ("SPAQ 1" / "SPAQ 2") so
    // the hcm layer can resolve the variant; keep whatever the model said
    // when it matches nothing (a not_due line is usually "").
    const configured = config.products.find(
      (p) =>
        norm(p.name) === norm(line.product) ||
        p.aliases.some((a) => norm(a) === norm(line.product)),
    );
    // By name only: both products share aliases such as "spaq".
    const given =
      line.status === 'delivered'
        ? config.products.find((p) => norm(p.name) === norm(line.packGiven ?? ''))
        : undefined;
    return [{
      individualIndex: line.individualIndex,
      product: configured?.name ?? line.product,
      status: line.status,
      ...(given ? { packGiven: given.name } : {}),
      ...(line.referralReason ? { referralReason: line.referralReason } : {}),
      ...(line.refusalReason ? { refusalReason: line.refusalReason } : {}),
      ...(line.recipientName ? { recipientName: line.recipientName } : {}),
    }];
  });
}

/**
 * The read-back: a heading line before the group, so the phone needs no logic.
 * One thing at a time: the first two must-fix lines, under a count of all of
 * them; or, with nothing to fix, the first two open reminders. Never both.
 */
function readback(blocking: Gap[], reminders: Gap[], config: BrainTenantConfig): Gap[] {
  const heading = (spoken: string): Gap => ({
    type: 'evidence',
    blocking: false,
    priority: 1,
    spoken,
  });
  if (blocking.length) {
    return [heading(fixCountLine(config.lines, blocking.length)), ...blocking.slice(0, MAX_MUST_FIX)];
  }
  const next = reminders.slice(0, MAX_REMINDERS);
  return next.length ? [heading(config.lines.summary.reminders.spoken), ...next] : [];
}

/** Turn a parsed model result into the wire VisitResult. */
export function toVisitResult(
  reading: RawModelResult,
  capture: VisitCapture,
  config: BrainTenantConfig,
  previous?: BrainResult,
  remindersHeard: readonly string[] = [],
): BrainResult {
  const raw = mergeWithPrevious(reading, previous, capture.transcript, config);
  const scenario = config.sopScenarios.find((s) => s.id === raw.scenario.id);
  const facts = childFacts(raw, config);
  const breaches = sickChildrenDosed({ delivery: toDeliveryLines(raw, config), eligibility: raw.eligibility });
  const reports = stepReports(
    raw,
    config,
    scenario,
    facts,
    openSteps(previous, config),
    capture.transcript,
    breaches,
  );

  const gap = (type: Gap['type'], blocking: boolean, spoken: string): Gap => ({
    type,
    blocking,
    priority: blocking ? 1 : 2,
    spoken,
  });
  const steps = sopGaps(reports, raw, facts, config);
  // No "hold the packs up to the camera" reminder: the brain runs at "Dastak
  // done", when the pack has already been handed over, so it could not help.
  const blocking = [
    ...breachLines(breaches, raw.individuals, config).map((line) => gap('sop', true, line)),
    ...steps.filter((g) => g.blocking),
    ...feverGaps(reports, raw, facts, config),
    ...fieldGaps(raw, config, facts),
    ...outcomeGaps(raw, config, facts, reports),
  ];
  // Ranked as ever; a reminder acted on drops out because it is no longer
  // found, and one not acted on is read again with the next (#314).
  const reminders = [
    ...deliveryChecks(raw, config, facts).map((line) => gap('delivery', false, line)),
    ...steps.filter((g) => !g.blocking),
  ];
  const gaps = readback(blocking, reminders, config);
  // Which reminders have been read at least once, for "Dastak confirm". Also
  // sent on its own, so a round whose result named nobody (and so is not sent
  // back as `previous`) loses none of them.
  const heard = new Set([
    ...(previous?.remindersHeard ?? []),
    ...remindersHeard,
    ...gaps.filter((g) => !g.blocking && g.priority > 1).map((g) => g.spoken),
  ]);

  const individuals = raw.individuals.map((p) => ({
    name: p.name,
    isHead: p.isHead,
    ...(p.ageYears !== null ? { age: p.ageYears } : {}),
    ...(p.gender ? { gender: p.gender } : {}),
    ...(p.relationship ? { relationship: p.relationship } : {}),
  }));
  // HCM rejects a household whose first member is not the head; if the model
  // named a head but marked nobody, mark the matching individual.
  if (individuals.length > 0 && !individuals.some((p) => p.isHead)) {
    const match = individuals.find((p) => norm(p.name) === norm(raw.household.headName));
    if (match) match.isHead = true;
  }

  const count = (status: DeliveryLine['status']) =>
    raw.delivery.filter((d) => d.status === status).length;
  const dosedAndReferred = raw.delivery.filter(
    (d) => d.status === 'delivered' && d.referralReason,
  ).length;

  return {
    household: {
      headName: raw.household.headName,
      memberCount: raw.household.memberCount,
      landmark: raw.household.landmark,
      // Resolved by the hcm layer from the worker's assignment; the brain
      // has no boundary source of its own.
      boundaryCode: '',
      lat: capture.gps.lat,
      lng: capture.gps.lng,
    },
    individuals,
    scenario: { id: raw.scenario.id, confidence: raw.scenario.confidence },
    sop: reports.map((r) => ({ item: r.step.item, kind: r.kind, status: r.status })),
    delivery: toDeliveryLines(raw, config),
    eligibility: raw.eligibility.map((e) => ({
      individualIndex: e.individualIndex,
      sick: e.sick,
      fever: e.fever,
      spaqRecently: e.spaqRecently,
    })),
    gaps,
    remindersHeard: [...heard],
    remindersOpen: reminders.map((g) => g.spoken),
    mustFixOpen: blocking.map((g) => g.spoken),
    hcmOutcome: raw.hcmOutcome,
    allClear: blocking.length === 0,
    summarySpoken: blocking.length
      ? fixCountLine(config.lines, blocking.length)
      : reminders.length
        ? ''
        : allGoodSummary(config.lines, {
          members: raw.household.memberCount,
          dosed: count('delivered'),
          refused: count('refused') > 0,
          referred: count('referred') + dosedAndReferred,
          absent: count('absent'),
        }),
  };
}

/** The response when Claude's output could not be used even after a retry. */
export function safeFallbackResult(
  capture: VisitCapture,
  config: BrainTenantConfig,
  remindersHeard: readonly string[] = [],
): BrainResult {
  const line = config.lines.couldNotProcess.spoken;
  return {
    // Handed back unchanged, so the next round still skips them.
    remindersHeard: [...remindersHeard],
    household: {
      headName: '',
      memberCount: 0,
      landmark: '',
      boundaryCode: '',
      lat: capture.gps.lat,
      lng: capture.gps.lng,
    },
    individuals: [],
    scenario: { id: config.sopScenarios[0]?.id ?? 'normal_delivery', confidence: 0 },
    sop: [],
    delivery: [],
    eligibility: [],
    gaps: [{ type: 'evidence', blocking: true, priority: 1, spoken: line }],
    hcmOutcome: 'delivered',
    allClear: false,
    summarySpoken: line,
  };
}
