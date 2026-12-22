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
 *  - round 2+ can only supply facts, never take them back (merge.ts);
 *  - no dose instruction is spoken in a household with a sick child;
 *  - read-back order: "N things to fix.", every "Must fix:" line, then
 *    "Reminders:" with at most 2 advisory lines, once per visit;
 *  - allClear is true exactly when nothing blocking remains.
 */

import type { DeliveryLine, Gap, VisitCapture, VisitResult } from '../../contracts';
import type { BrainSopScenario, BrainTenantConfig, SopStep } from './config';
import { mergeWithPrevious, openSteps, stepSupplied } from './merge';
import type { RawModelResult, RawSopCheck } from './schema';
import {
  allGoodSummary,
  capitalise,
  fill,
  fixCountLine,
  joinNames,
  numberWord,
  ordinalWord,
  safeName,
} from './wording';

const MAX_REMINDERS = 2;

/** The phone passes this back as `previous`; the extra field rides along. */
export type BrainResult = VisitResult & { remindersSpoken?: boolean };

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
}

/**
 * The chosen scenario's reported steps in SOP file order. Steps left open last
 * round stay open until supplied, and the sick-child step is forced to missed
 * when a sick child is recorded as dosed.
 */
function stepReports(
  raw: RawModelResult,
  config: BrainTenantConfig,
  scenario: BrainSopScenario | undefined,
  facts: ChildFacts,
  open: SopStep[],
  transcript: string,
): StepReport[] {
  const reported = new Map(raw.sop.map((s) => [s.id, s.status]));
  const stillOpen = new Set(open.map((s) => s.id));
  const sickDosed = [...facts.sick].some((i) => facts.dosed.has(i));

  return config.sopScenarios.flatMap((s) =>
    [
      ...s.requiredActions.map((step) => ({ step, kind: 'action' as const })),
      ...s.messages.map((step) => ({ step, kind: 'message' as const })),
    ].flatMap(({ step, kind }) => {
      if (sickDosed && step.whenSickChildDosed) return [{ step, kind, status: 'missed' as const }];
      if (stillOpen.has(step.id)) {
        const status = stepSupplied(step, raw, transcript) ? 'covered' : 'missed';
        return [{ step, kind, status: status as RawSopCheck['status'] }];
      }
      const status = s.id === scenario?.id ? reported.get(step.id) : undefined;
      return status ? [{ step, kind, status }] : [];
    }),
  );
}

function sopLine(step: SopStep, raw: RawModelResult, facts: ChildFacts): string {
  const about =
    step.about === 'sick'
      ? [...facts.sick]
      : step.about === 'dosed' && facts.dosed.size
        ? [...facts.dosed]
        : facts.children;
  return fill(step.spoken, { child: joinNames(about.map((i) => raw.individuals[i]?.name ?? '')) });
}

function sopGaps(reports: StepReport[], raw: RawModelResult, facts: ChildFacts): Gap[] {
  return reports.flatMap(({ step, status }) => {
    const blocking = step.ifMissed === 'blocking';
    if (status === 'covered' || (status === 'partial' && !blocking)) return [];
    if (step.speakOnlyIf && facts.sick.size) return [];
    if (step.speakOnlyIf === 'dose_given' && !facts.dosed.size) return [];
    const line = sopLine(step, raw, facts);
    return [
      {
        type: 'sop' as const,
        blocking,
        priority: blocking ? (1 as const) : (3 as const),
        spoken: blocking ? `Must fix: ${line}` : capitalise(line),
      },
    ];
  });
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
  return `Must fix: ${line}`;
}

/** Why a result may not be written to HCM, as lines for the earphone. */
export function filingBlockers(result: VisitResult, config: BrainTenantConfig): string[] {
  const gaps = Array.isArray(result.gaps) ? result.gaps : [];
  const lines = gaps.filter((g) => g?.blocking === true).map((g) => String(g.spoken ?? ''));
  const count = memberCountLine(
    result.household.memberCount,
    result.individuals.map((p) => p?.name),
    config,
  );
  if (count) lines.push(count);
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
    ...lines.map((line) => `Must fix: ${line}`),
  ].map((spoken) => ({ type: 'mandatory_field', blocking: true, priority: 1, spoken }));
}

function toDeliveryLines(raw: RawModelResult, config: BrainTenantConfig): DeliveryLine[] {
  return raw.delivery.map((line) => {
    // Normalise the product to the configured name ("SPAQ 1" / "SPAQ 2") so
    // the hcm layer can resolve the variant; keep whatever the model said
    // when it matches nothing (a not_due line is usually "").
    const configured = config.products.find(
      (p) =>
        norm(p.name) === norm(line.product) ||
        p.aliases.some((a) => norm(a) === norm(line.product)),
    );
    return {
      individualIndex: line.individualIndex,
      product: configured?.name ?? line.product,
      status: line.status,
      ...(line.referralReason ? { referralReason: line.referralReason } : {}),
      ...(line.refusalReason ? { refusalReason: line.refusalReason } : {}),
      ...(line.recipientName ? { recipientName: line.recipientName } : {}),
    };
  });
}

/** The read-back: a heading line before each group, so the phone needs no logic. */
function readback(
  blocking: Gap[],
  reminders: Gap[],
  config: BrainTenantConfig,
): Gap[] {
  const heading = (spoken: string): Gap => ({
    type: 'evidence',
    blocking: false,
    priority: 1,
    spoken,
  });
  return [
    ...(blocking.length ? [heading(fixCountLine(config.lines, blocking.length)), ...blocking] : []),
    ...(reminders.length
      ? [heading(config.lines.summary.reminders.spoken), ...reminders]
      : []),
  ];
}

/** Turn a parsed model result into the wire VisitResult. */
export function toVisitResult(
  reading: RawModelResult,
  capture: VisitCapture,
  config: BrainTenantConfig,
  previous?: BrainResult,
): BrainResult {
  const raw = mergeWithPrevious(reading, previous, capture.transcript);
  const scenario = config.sopScenarios.find((s) => s.id === raw.scenario.id);
  const facts = childFacts(raw, config);
  const reports = stepReports(
    raw,
    config,
    scenario,
    facts,
    openSteps(previous, config),
    capture.transcript,
  );

  const all = [...sopGaps(reports, raw, facts), ...fieldGaps(raw, config, facts)];
  const blocking = all.filter((g) => g.blocking);
  const reminded = previous?.remindersSpoken === true;
  const reminders = reminded ? [] : all.filter((g) => !g.blocking).slice(0, MAX_REMINDERS);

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
    gaps: readback(blocking, reminders, config),
    remindersSpoken: reminded || reminders.length > 0,
    hcmOutcome: raw.hcmOutcome,
    allClear: blocking.length === 0,
    summarySpoken: blocking.length
      ? fixCountLine(config.lines, blocking.length)
      : allGoodSummary(config.lines, {
          members: raw.household.memberCount,
          dosed: count('delivered'),
          refused: count('refused') > 0,
          referred: count('referred'),
          absent: count('absent'),
        }),
  };
}

/** The response when Claude's output could not be used even after a retry. */
export function safeFallbackResult(capture: VisitCapture, config: BrainTenantConfig): VisitResult {
  const line = config.lines.couldNotProcess.spoken;
  return {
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
