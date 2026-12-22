/**
 * Deterministic post-processing of Claude's output.
 *
 * The model proposes; these rules dispose. Everything the product promises
 * about gaps is enforced here in code, not in the prompt:
 *
 *  - blocking is allowed only for a missing askByVoice mandatory field, or a
 *    missed SOP step the SOP file marks ifMissed "blocking";
 *  - optional fields (DOB, gender, phone, address lines) never produce a gap;
 *  - at most 3 advisory gaps are spoken, by priority;
 *  - on round 2+, advisory gaps already spoken are not repeated;
 *  - allClear is true exactly when nothing blocking remains.
 */

import type {
  DeliveryLine,
  Gap,
  VisitCapture,
  VisitResult,
} from '../../contracts';
import type { BrainSopScenario, BrainTenantConfig } from './config';
import type { RawGap, RawModelResult } from './schema';

const MAX_ADVISORY_SPOKEN = 3;

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/** A stable identity for a gap, so round 2 can tell "same gap" apart. */
export function gapKey(gap: { type: string; field?: string | null; item?: string | null; spoken: string }): string {
  const detail = gap.field ?? gap.item ?? norm(gap.spoken);
  return `${gap.type}:${norm(String(detail))}`;
}

/**
 * Enforce what is allowed to block. Returns gaps with `blocking` corrected,
 * dropping gaps that should never have existed (optional-field questions).
 */
export function enforceGapRules(
  gaps: RawGap[],
  config: BrainTenantConfig,
  scenario: BrainSopScenario | undefined,
): RawGap[] {
  const askByVoiceFields = new Set(
    config.mandatoryFields.filter((f) => f.askByVoice).map((f) => norm(f.field)),
  );
  const blockingItems = new Set(
    [...(scenario?.requiredActions ?? []), ...(scenario?.messages ?? [])]
      .filter((step) => step.ifMissed === 'blocking')
      .map((step) => norm(step.item)),
  );

  const result: RawGap[] = [];
  for (const gap of gaps) {
    if (gap.type === 'mandatory_field') {
      // A field gap must name an askByVoice mandatory field. Anything else is
      // a question about an optional field (DOB, gender, phone, address) and
      // is dropped outright - optional fields never produce a gap.
      const field = gap.field ? norm(gap.field) : '';
      const known =
        askByVoiceFields.has(field) ||
        [...askByVoiceFields].some((f) => field.endsWith(f) || f.endsWith(field));
      if (!field || !known) continue;
      result.push(gap);
      continue;
    }
    if (gap.type === 'sop') {
      const item = gap.item ? norm(gap.item) : '';
      const canBlock = item !== '' && blockingItems.has(item);
      result.push({ ...gap, blocking: gap.blocking && canBlock });
      continue;
    }
    // delivery and evidence gaps are advisory by definition: a count mismatch
    // or unclear evidence never blocks filing.
    result.push({ ...gap, blocking: false });
  }
  return result;
}

/**
 * Round 2+: advisory gaps the earphone already spoke are not repeated.
 * Blocking gaps persist until actually fixed (the model simply stops
 * producing them once the new transcript answers them).
 */
export function dropRepeatedAdvisory(gaps: RawGap[], previous: VisitResult | undefined): RawGap[] {
  if (!previous) return gaps;
  const spokenBefore = new Set(previous.gaps.map((g) => gapKey(g)));
  return gaps.filter((g) => g.blocking || !spokenBefore.has(gapKey(g)));
}

/** Keep every blocking gap; speak at most MAX_ADVISORY_SPOKEN advisory ones. */
export function capAdvisory(gaps: RawGap[]): RawGap[] {
  const sorted = [...gaps].sort(
    (a, b) => Number(b.blocking) - Number(a.blocking) || a.priority - b.priority,
  );
  const blocking = sorted.filter((g) => g.blocking);
  const advisory = sorted.filter((g) => !g.blocking).slice(0, MAX_ADVISORY_SPOKEN);
  return [...blocking, ...advisory];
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

/**
 * Turn a parsed model result into the wire VisitResult, applying every gap
 * rule and the round-2 merge.
 */
export function toVisitResult(
  raw: RawModelResult,
  capture: VisitCapture,
  config: BrainTenantConfig,
  previous?: VisitResult,
): VisitResult {
  const scenario = config.sopScenarios.find((s) => s.id === raw.scenario.id);

  const gaps = capAdvisory(
    dropRepeatedAdvisory(enforceGapRules(raw.gaps, config, scenario), previous),
  );

  // Keep only SOP lines that exist in the chosen scenario's config, so the
  // readback never scores the worker against an SOP line nobody wrote.
  const scenarioItems = new Map<string, 'action' | 'message'>();
  for (const step of scenario?.requiredActions ?? []) scenarioItems.set(norm(step.item), 'action');
  for (const step of scenario?.messages ?? []) scenarioItems.set(norm(step.item), 'message');
  const sop = raw.sop
    .filter((s) => scenarioItems.has(norm(s.item)))
    .map((s) => ({ ...s, kind: scenarioItems.get(norm(s.item))! }));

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

  const blockingRemains = gaps.some((g) => g.blocking);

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
    sop,
    delivery: toDeliveryLines(raw, config),
    eligibility: raw.eligibility.map((e) => ({
      individualIndex: e.individualIndex,
      sick: e.sick,
      fever: e.fever,
      spaqRecently: e.spaqRecently,
    })),
    gaps: gaps.map((g): Gap => ({
      type: g.type,
      blocking: g.blocking,
      priority: g.priority,
      spoken: g.spoken,
    })),
    hcmOutcome: raw.hcmOutcome,
    allClear: !blockingRemains,
    summarySpoken: raw.summarySpoken,
  };
}

/** The response when Claude's output could not be used even after a retry. */
export function safeFallbackResult(capture: VisitCapture, config: BrainTenantConfig): VisitResult {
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
    gaps: [
      {
        type: 'evidence',
        blocking: true,
        priority: 1,
        spoken: 'I could not process this visit. Please say Dastak done again.',
      },
    ],
    hcmOutcome: 'delivered',
    allClear: false,
    summarySpoken: 'This visit could not be processed. Please say Dastak done again.',
  };
}
