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
  id: string;
  status: 'covered' | 'partial' | 'missed';
  /** Words from the transcript showing the step was done; "" when missed. */
  quote: string;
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
  /** Transcript words recording the referral; needed with referralReason. */
  referralQuote: string | null;
  /** The pack actually handed over, as said or seen; never inferred from age. */
  packGiven: string | null;
}

export interface RawEligibility {
  /** Index into individuals[] of the child under 5. */
  individualIndex: number;
  sick: boolean | null;
  fever: boolean | null;
  spaqRecently: boolean | null;
}

export interface RawModelResult {
  household: {
    headName: string;
    memberCount: number;
    landmark: string;
    /** Set only when someone explicitly corrected the number of people. */
    memberCountCorrection: { count: number; quote: string } | null;
  };
  individuals: RawIndividual[];
  scenario: { id: string; confidence: number };
  sop: RawSopCheck[];
  delivery: RawDeliveryLine[];
  eligibility: RawEligibility[];
  photos: {
    /** Children seen or heard being dosed; null when it cannot be told. */
    dosesSeen: number | null;
    /** Photos were sent and none shows the packs clearly. */
    unclear: boolean;
  };
  hcmOutcome: 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';
}

const OUTCOMES = ['delivered', 'refused', 'referred', 'closed', 'ineligible'] as const;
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
    'photos',
    'hcmOutcome',
  ],
  properties: {
    household: {
      type: 'object',
      additionalProperties: false,
      required: ['headName', 'memberCount', 'landmark', 'memberCountCorrection'],
      properties: {
        headName: { type: 'string', description: 'Head of household name as spoken; "" if never heard.' },
        memberCount: { type: 'integer', description: 'People living in the household; 0 if never heard.' },
        landmark: { type: 'string', description: 'Any spoken landmark; "" if none.' },
        memberCountCorrection: {
          anyOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['count', 'quote'],
              properties: { count: { type: 'integer' }, quote: { type: 'string' } },
            },
            { type: 'null' },
          ],
        },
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
      description: 'One entry per SOP step of the chosen scenario.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'status', 'quote'],
        properties: {
          id: { type: 'string', description: 'The step id from the scenario.' },
          status: { type: 'string', enum: [...SOP_STATUSES] },
          quote: { type: 'string', description: 'Exact transcript words showing it was done; "" if not.' },
        },
      },
    },
    delivery: {
      type: 'array',
      description: 'One line per child under 5, in individuals[] order.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'individualIndex',
          'product',
          'status',
          'referralReason',
          'refusalReason',
          'recipientName',
          'referralQuote',
          'packGiven',
        ],
        properties: {
          individualIndex: { type: 'integer', description: 'Index into individuals[] of this child.' },
          product: { type: 'string', description: '"SPAQ 1" (3-11 months), "SPAQ 2" (12-59 months), "" when not_due.' },
          status: { type: 'string', enum: [...DELIVERY_STATUSES] },
          referralReason: {
            anyOf: [{ type: 'string', enum: [...REFERRAL_REASONS] }, { type: 'null' }],
            description: 'Set when a referral is recorded for this child, whatever the status.',
          },
          referralQuote: { type: ['string', 'null'], description: 'Exact transcript words recording the referral.' },
          packGiven: { type: ['string', 'null'], description: 'The product name actually handed over, only if said or clearly seen.' },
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
    photos: {
      type: 'object',
      additionalProperties: false,
      required: ['dosesSeen', 'unclear'],
      properties: {
        dosesSeen: { type: ['integer', 'null'], description: "Children seen or heard being given today's dose." },
        unclear: { type: 'boolean', description: 'Photos were sent and none shows the packs clearly.' },
      },
    },
    hcmOutcome: { type: 'string', enum: [...OUTCOMES] },
  },
} as const;

/** `code` is safe to log; the message may quote the reply and is not. */
export class ParseError extends Error {
  constructor(
    message: string,
    readonly code: 'INVALID_JSON' | 'BAD_SHAPE' | 'UNKNOWN_SCENARIO' = 'BAD_SHAPE',
  ) {
    super(message);
  }
}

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
    throw new ParseError('output is not valid JSON', 'INVALID_JSON');
  }
  const root = obj(json, '$');

  const h = obj(root.household, '$.household');
  const correction =
    h.memberCountCorrection === null || h.memberCountCorrection === undefined
      ? null
      : obj(h.memberCountCorrection, '$.household.memberCountCorrection');
  const household = {
    memberCountCorrection: correction && {
      count: num(correction.count, '$.household.memberCountCorrection.count'),
      quote: str(correction.quote, '$.household.memberCountCorrection.quote'),
    },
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
      id: str(o.id, `${p}.id`),
      quote: str(o.quote, `${p}.quote`),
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
      referralQuote: strOrNull(o.referralQuote, `${p}.referralQuote`),
      packGiven: strOrNull(o.packGiven, `${p}.packGiven`),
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

  const ph = obj(root.photos, '$.photos');
  const photos = {
    dosesSeen:
      ph.dosesSeen === null || ph.dosesSeen === undefined
        ? null
        : num(ph.dosesSeen, '$.photos.dosesSeen'),
    unclear: bool(ph.unclear, '$.photos.unclear'),
  };

  return {
    photos,
    household,
    individuals,
    scenario,
    sop,
    delivery,
    eligibility,
    hcmOutcome: oneOf(root.hcmOutcome, OUTCOMES, '$.hcmOutcome'),
  };
}
