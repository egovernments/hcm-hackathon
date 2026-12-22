/**
 * The shape Claude must return, and the parser that refuses anything else.
 *
 * The JSON schema is sent as `output_config.format`, so the API already
 * constrains the output. `parseModelOutput` still validates by hand: the eval
 * and the round-2 merge depend on the parsed object being exactly right, a
 * refusal or truncation can still produce junk, and the unit tests need to
 * exercise the contract without an API key.
 */

export interface RawIndividual {
  name: string;
  isHead: boolean;
  /** Years; fractional for infants (0.5 = six months). Null when never heard. */
  ageYears: number | null;
  gender: string | null;
  relationship: string | null;
}

export interface RawSopCheck {
  item: string;
  kind: 'action' | 'message';
  status: 'covered' | 'partial' | 'missed';
}

export interface RawDeliveryLine {
  /** Index into individuals[] of the child under 5 this line is about. */
  individualIndex: number;
  /** "SPAQ 1" (3-11 months), "SPAQ 2" (12-59 months), or "" when not due. */
  product: string;
  status: 'delivered' | 'refused' | 'absent' | 'referred' | 'not_due';
  referralReason: 'child_sick' | 'child_vomiting' | 'allergic_reaction' | null;
  refusalReason: string | null;
  recipientName: string | null;
}

export interface RawEligibility {
  /** Index into individuals[] of the child under 5. */
  individualIndex: number;
  sick: boolean | null;
  fever: boolean | null;
  spaqRecently: boolean | null;
}

export interface RawGap {
  type: 'mandatory_field' | 'sop' | 'delivery' | 'evidence';
  blocking: boolean;
  priority: 1 | 2 | 3 | 4;
  spoken: string;
  /** For mandatory_field gaps: the mandatoryFields[].field this refers to. */
  field: string | null;
  /** For sop gaps: the SOP line (verbatim from the scenario) that was missed. */
  item: string | null;
}

export interface RawModelResult {
  household: {
    headName: string;
    memberCount: number;
    landmark: string;
  };
  individuals: RawIndividual[];
  scenario: { id: string; confidence: number };
  sop: RawSopCheck[];
  delivery: RawDeliveryLine[];
  eligibility: RawEligibility[];
  gaps: RawGap[];
  hcmOutcome: 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';
  summarySpoken: string;
}

const GAP_TYPES = ['mandatory_field', 'sop', 'delivery', 'evidence'] as const;
const OUTCOMES = ['delivered', 'refused', 'referred', 'closed', 'ineligible'] as const;
const SOP_KINDS = ['action', 'message'] as const;
const SOP_STATUSES = ['covered', 'partial', 'missed'] as const;
const DELIVERY_STATUSES = ['delivered', 'refused', 'absent', 'referred', 'not_due'] as const;
const REFERRAL_REASONS = ['child_sick', 'child_vomiting', 'allergic_reaction'] as const;

/** JSON schema for `output_config.format`. Mirrors RawModelResult exactly. */
export const MODEL_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'household',
    'individuals',
    'scenario',
    'sop',
    'delivery',
    'eligibility',
    'gaps',
    'hcmOutcome',
    'summarySpoken',
  ],
  properties: {
    household: {
      type: 'object',
      additionalProperties: false,
      required: ['headName', 'memberCount', 'landmark'],
      properties: {
        headName: { type: 'string', description: 'Head of household name as spoken; "" if never heard.' },
        memberCount: { type: 'integer', description: 'People living in the household; 0 if never heard.' },
        landmark: { type: 'string', description: 'Any spoken landmark; "" if none.' },
      },
    },
    individuals: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'isHead', 'ageYears', 'gender', 'relationship'],
        properties: {
          name: { type: 'string', description: 'Given name as spoken; "" if a person was described but never named.' },
          isHead: { type: 'boolean' },
          ageYears: {
            type: ['number', 'null'],
            description: 'Age in years, fractional for infants (7 months = 0.58). null when never stated.',
          },
          gender: {
            anyOf: [
              { type: 'string', enum: ['MALE', 'FEMALE', 'OTHER', 'TRANSGENDER'] },
              { type: 'null' },
            ],
          },
          relationship: { type: ['string', 'null'], description: 'Relationship to the head, as spoken.' },
        },
      },
    },
    scenario: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'confidence'],
      properties: {
        id: { type: 'string', description: 'One of the configured sopScenarios ids.' },
        confidence: { type: 'number', description: '0 to 1.' },
      },
    },
    sop: {
      type: 'array',
      description: 'One entry per requiredAction and message of the chosen scenario, item copied verbatim.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item', 'kind', 'status'],
        properties: {
          item: { type: 'string' },
          kind: { type: 'string', enum: [...SOP_KINDS] },
          status: { type: 'string', enum: [...SOP_STATUSES] },
        },
      },
    },
    delivery: {
      type: 'array',
      description: 'One line per child under 5, in individuals[] order.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['individualIndex', 'product', 'status', 'referralReason', 'refusalReason', 'recipientName'],
        properties: {
          individualIndex: { type: 'integer', description: 'Index into individuals[] of this child.' },
          product: { type: 'string', description: '"SPAQ 1" (3-11 months), "SPAQ 2" (12-59 months), "" when not_due.' },
          status: { type: 'string', enum: [...DELIVERY_STATUSES] },
          referralReason: {
            anyOf: [{ type: 'string', enum: [...REFERRAL_REASONS] }, { type: 'null' }],
            description: 'Required when status is referred.',
          },
          refusalReason: { type: ['string', 'null'], description: "The caregiver's reason in their own words, when status is refused." },
          recipientName: { type: ['string', 'null'], description: 'The adult who received the doses when the head is away.' },
        },
      },
    },
    eligibility: {
      type: 'array',
      description: 'One entry per child under 5, in individuals[] order. null = not asked (for example the child was absent).',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['individualIndex', 'sick', 'fever', 'spaqRecently'],
        properties: {
          individualIndex: { type: 'integer', description: 'Index into individuals[] of this child.' },
          sick: { type: ['boolean', 'null'] },
          fever: { type: ['boolean', 'null'] },
          spaqRecently: { type: ['boolean', 'null'], description: 'SPAQ or SP/AQ given in the last month.' },
        },
      },
    },
    gaps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'blocking', 'priority', 'spoken', 'field', 'item'],
        properties: {
          type: { type: 'string', enum: [...GAP_TYPES] },
          blocking: { type: 'boolean' },
          priority: { type: 'integer', enum: [1, 2, 3, 4] },
          spoken: { type: 'string', description: 'One short plain-English instruction for the earphone.' },
          field: { type: ['string', 'null'] },
          item: { type: ['string', 'null'] },
        },
      },
    },
    hcmOutcome: { type: 'string', enum: [...OUTCOMES] },
    summarySpoken: { type: 'string', description: 'The whole door in one short spoken sentence.' },
  },
} as const;

class ParseError extends Error {}

function fail(path: string, want: string, got: unknown): never {
  throw new ParseError(`${path}: expected ${want}, got ${JSON.stringify(got)?.slice(0, 80)}`);
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') fail(path, 'string', v);
  return v;
}
function strOrNull(v: unknown, path: string): string | null {
  if (v === null || v === undefined) return null;
  return str(v, path);
}
function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'number', v);
  return v;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'boolean', v);
  return v;
}
function oneOf<T extends string>(v: unknown, values: readonly T[], path: string): T {
  if (typeof v !== 'string' || !values.includes(v as T)) fail(path, values.join('|'), v);
  return v as T;
}
function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'array', v);
  return v;
}
function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'object', v);
  return v as Record<string, unknown>;
}

/**
 * Parse Claude's raw text into a RawModelResult, or throw with a reason the
 * retry prompt can quote. Never logs the input (it may carry personal data).
 */
export function parseModelOutput(text: string): RawModelResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ParseError('output is not valid JSON');
  }
  const root = obj(json, '$');

  const h = obj(root.household, '$.household');
  const household = {
    headName: str(h.headName, '$.household.headName'),
    memberCount: num(h.memberCount, '$.household.memberCount'),
    landmark: str(h.landmark, '$.household.landmark'),
  };

  const individuals = arr(root.individuals, '$.individuals').map((v, i) => {
    const p = `$.individuals[${i}]`;
    const o = obj(v, p);
    return {
      name: str(o.name, `${p}.name`),
      isHead: bool(o.isHead, `${p}.isHead`),
      ageYears: o.ageYears === null || o.ageYears === undefined ? null : num(o.ageYears, `${p}.ageYears`),
      gender: strOrNull(o.gender, `${p}.gender`),
      relationship: strOrNull(o.relationship, `${p}.relationship`),
    };
  });

  const s = obj(root.scenario, '$.scenario');
  const scenario = {
    id: str(s.id, '$.scenario.id'),
    confidence: Math.min(1, Math.max(0, num(s.confidence, '$.scenario.confidence'))),
  };

  const sop = arr(root.sop, '$.sop').map((v, i) => {
    const p = `$.sop[${i}]`;
    const o = obj(v, p);
    return {
      item: str(o.item, `${p}.item`),
      kind: oneOf(o.kind, SOP_KINDS, `${p}.kind`),
      status: oneOf(o.status, SOP_STATUSES, `${p}.status`),
    };
  });

  const delivery = arr(root.delivery, '$.delivery').map((v, i) => {
    const p = `$.delivery[${i}]`;
    const o = obj(v, p);
    const individualIndex = Math.round(num(o.individualIndex, `${p}.individualIndex`));
    if (individualIndex < 0 || individualIndex >= individuals.length) {
      fail(`${p}.individualIndex`, `0..${individuals.length - 1}`, individualIndex);
    }
    return {
      individualIndex,
      product: str(o.product, `${p}.product`),
      status: oneOf(o.status, DELIVERY_STATUSES, `${p}.status`),
      referralReason:
        o.referralReason === null || o.referralReason === undefined
          ? null
          : oneOf(o.referralReason, REFERRAL_REASONS, `${p}.referralReason`),
      refusalReason: strOrNull(o.refusalReason, `${p}.refusalReason`),
      recipientName: strOrNull(o.recipientName, `${p}.recipientName`),
    };
  });

  const eligibility = arr(root.eligibility, '$.eligibility').map((v, i) => {
    const p = `$.eligibility[${i}]`;
    const o = obj(v, p);
    const individualIndex = Math.round(num(o.individualIndex, `${p}.individualIndex`));
    if (individualIndex < 0 || individualIndex >= individuals.length) {
      fail(`${p}.individualIndex`, `0..${individuals.length - 1}`, individualIndex);
    }
    const boolOrNull = (value: unknown, path: string): boolean | null =>
      value === null || value === undefined ? null : bool(value, path);
    return {
      individualIndex,
      sick: boolOrNull(o.sick, `${p}.sick`),
      fever: boolOrNull(o.fever, `${p}.fever`),
      spaqRecently: boolOrNull(o.spaqRecently, `${p}.spaqRecently`),
    };
  });

  const gaps = arr(root.gaps, '$.gaps').map((v, i) => {
    const p = `$.gaps[${i}]`;
    const o = obj(v, p);
    const priority = Math.round(num(o.priority, `${p}.priority`));
    if (priority < 1 || priority > 4) fail(`${p}.priority`, '1..4', priority);
    return {
      type: oneOf(o.type, GAP_TYPES, `${p}.type`),
      blocking: bool(o.blocking, `${p}.blocking`),
      priority: priority as 1 | 2 | 3 | 4,
      spoken: str(o.spoken, `${p}.spoken`),
      field: strOrNull(o.field, `${p}.field`),
      item: strOrNull(o.item, `${p}.item`),
    };
  });

  return {
    household,
    individuals,
    scenario,
    sop,
    delivery,
    eligibility,
    gaps,
    hcmOutcome: oneOf(root.hcmOutcome, OUTCOMES, '$.hcmOutcome'),
    summarySpoken: str(root.summarySpoken, '$.summarySpoken'),
  };
}
