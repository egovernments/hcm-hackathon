/**
 * The compact answer Claude writes, and its expansion into RawModelResult.
 *
 * The wait after "Dastak done" follows the number of tokens Claude writes, so
 * the answer carries ids and short codes only: SOP step ids with a one-letter
 * status, child indexes, product names from the config, enums. Nothing code
 * already has is repeated - the product due for an age comes from the age
 * bands, the SOP wording from the SOP file - and a transcript quote is asked
 * for only where a rule needs one as proof (steps still open from an earlier
 * round, a recorded referral, a corrected member count).
 *
 * The schema is built from the tenant config, so scenario ids, step ids and
 * product names are enums the API enforces. `parseCompactOutput` expands the
 * answer and runs it through `parseModelOutput`, so everything after this file
 * sees the same RawModelResult as before.
 */

import type { BrainTenantConfig } from './config';
import { ParseError, parseModelOutput, type RawDeliveryLine, type RawModelResult } from './schema';

const SOP_CODES = { c: 'covered', p: 'partial', m: 'missed' } as const;
const DELIVERY_CODES = {
  d: 'delivered',
  rf: 'refused',
  ab: 'absent',
  rr: 'referred',
  nd: 'not_due',
  no: 'pending',
} as const;
const GENDER_CODES = { M: 'MALE', F: 'FEMALE', O: 'OTHER', T: 'TRANSGENDER' } as const;
const OUTCOMES = ['delivered', 'refused', 'referred', 'closed', 'ineligible'] as const;

type SopCode = keyof typeof SOP_CODES;
type DeliveryCode = keyof typeof DELIVERY_CODES;
type GenderCode = keyof typeof GENDER_CODES;

/** What Claude writes. Key meanings are in the schema descriptions below. */
export interface CompactResult {
  h: { n: string; c: number; l: string; fix: { count: number; quote: string } | null };
  p: Array<{ n: string; h: boolean; a: number | null; g: GenderCode | null; r: string | null }>;
  sc: string;
  cf: number;
  sop: Array<{ id: string; s: SopCode }>;
  ev: Array<{ id: string; q: string }>;
  d: Array<{
    i: number;
    st: DeliveryCode;
    rr: string | null;
    rq: string | null;
    why: string | null;
    to: string | null;
    pk: string | null;
    aw: string | null;
    ho: boolean;
    gq: string | null;
  }>;
  e: Array<{ i: number; s: boolean | null; f: boolean | null; q: boolean | null }>;
  ph: { n: number | null; u: boolean };
  o: (typeof OUTCOMES)[number];
}

function stepIds(config: BrainTenantConfig): string[] {
  return config.sopScenarios.flatMap((s) => [...s.requiredActions, ...s.messages].map((x) => x.id));
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

/** JSON schema for `output_config.format`, built from the tenant config. */
export function buildCompactSchema(config: BrainTenantConfig): Record<string, unknown> {
  const steps = stepIds(config);
  const products = config.products.map((p) => p.name);
  const object = (properties: Record<string, unknown>) => ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  });

  return object({
    h: object({
      n: { type: 'string', description: 'Head of household name as spoken; "" if never heard.' },
      c: { type: 'integer', description: 'People living in the household; 0 if never heard.' },
      l: { type: 'string', description: 'Any spoken landmark; "" if none.' },
      fix: nullable(object({ count: { type: 'integer' }, quote: { type: 'string' } })),
    }),
    p: {
      type: 'array',
      description: 'Every person heard about.',
      items: object({
        n: { type: 'string', description: 'Name as spoken; "" if described but never named.' },
        h: { type: 'boolean', description: 'Is the head of household.' },
        a: { type: ['number', 'null'], description: 'Age in years, fractional for infants; null if never said.' },
        g: nullable({ type: 'string', enum: Object.keys(GENDER_CODES) }),
        r: { type: ['string', 'null'], description: 'Relationship to the head, as spoken.' },
      }),
    },
    sc: { type: 'string', enum: config.sopScenarios.map((s) => s.id), description: 'Scenario id.' },
    cf: { type: 'number', description: 'Confidence in the scenario, 0 to 1.' },
    sop: {
      type: 'array',
      description: 'One entry per SOP step of the chosen scenario: c covered, p partial, m missed.',
      items: object({
        id: { type: 'string', enum: steps },
        s: { type: 'string', enum: Object.keys(SOP_CODES) },
      }),
    },
    ev: {
      type: 'array',
      description: 'Proof quotes, only where the instructions ask for one; usually empty.',
      items: object({
        id: { type: 'string', enum: steps },
        q: { type: 'string', description: 'Exact transcript words.' },
      }),
    },
    d: {
      type: 'array',
      description: 'One line per child under 5, in p[] order.',
      items: object({
        i: { type: 'integer', description: 'Index into p[] of this child.' },
        st: {
          type: 'string',
          enum: Object.keys(DELIVERY_CODES),
          description: 'd delivered, rf refused, ab not at home, rr referred, nd not due, no nothing said yet.',
        },
        rr: nullable({ type: 'string', enum: [...config.referral.fallbackReasons] }),
        rq: { type: ['string', 'null'], description: 'Exact transcript words recording the referral.' },
        why: { type: ['string', 'null'], description: "The caregiver's reason for refusing, in their words." },
        to: { type: ['string', 'null'], description: 'The adult who received the doses, when not the head.' },
        pk: nullable({ type: 'string', enum: products }),
        aw: { type: ['string', 'null'], description: 'With ab: exact transcript words saying the child is not at home.' },
        ho: { type: 'boolean', description: "Photos clearly show this child's pack handed to the family." },
        gq: { type: ['string', 'null'], description: 'With no: exact transcript words asking the family to give the dose.' },
      }),
    },
    e: {
      type: 'array',
      description: 'One entry per child under 5, in p[] order. null = not asked.',
      items: object({
        i: { type: 'integer', description: 'Index into p[] of this child.' },
        s: { type: ['boolean', 'null'], description: 'Sick.' },
        f: { type: ['boolean', 'null'], description: 'Fever.' },
        q: { type: ['boolean', 'null'], description: 'SPAQ or SP/AQ given in the last month.' },
      }),
    },
    ph: object({
      n: { type: ['integer', 'null'], description: "Children seen or heard being given today's dose." },
      u: { type: 'boolean', description: 'Photos were sent and none shows the packs clearly.' },
    }),
    o: { type: 'string', enum: [...OUTCOMES], description: 'Household summary outcome.' },
  });
}

/** The product due for a child of this age, from the age bands; "" when none. */
function productDue(ageYears: number | null | undefined, config: BrainTenantConfig): string {
  if (ageYears === null || ageYears === undefined) return '';
  const months = Math.round(ageYears * 12);
  const band = config.campaign.ageBands.find(
    (b) => months >= b.minAgeMonths && months <= b.maxAgeMonths,
  );
  return config.products.find((p) => p.ageBandId === band?.id)?.name ?? '';
}

function code<T extends Record<string, string>>(codes: T, value: unknown, path: string): T[keyof T] {
  if (typeof value !== 'string' || !(value in codes)) {
    throw new ParseError(
      `${path}: expected ${Object.keys(codes).join('|')}, got ${JSON.stringify(value)?.slice(0, 40)}`,
    );
  }
  return codes[value as keyof T];
}

/**
 * Parse Claude's compact text into a RawModelResult, or throw with a reason
 * the retry prompt can quote. Never logs the input.
 */
export function parseCompactOutput(text: string, config: BrainTenantConfig): RawModelResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ParseError('output is not valid JSON', 'INVALID_JSON');
  }
  const root = (json ?? {}) as Partial<CompactResult>;
  const list = <T>(value: T[] | undefined, path: string): T[] => {
    if (!Array.isArray(value)) throw new ParseError(`${path}: expected array`);
    return value;
  };
  const people = list(root.p, '$.p');
  const quotes = new Map(list(root.ev, '$.ev').map((x) => [x?.id, x?.q]));

  const expanded = {
    household: {
      headName: root.h?.n,
      memberCount: root.h?.c,
      landmark: root.h?.l,
      memberCountCorrection: root.h?.fix ?? null,
    },
    individuals: people.map((x, i) => ({
      name: x?.n,
      isHead: x?.h,
      ageYears: x?.a ?? null,
      gender: x?.g === null || x?.g === undefined ? null : code(GENDER_CODES, x.g, `$.p[${i}].g`),
      relationship: x?.r ?? null,
    })),
    scenario: { id: root.sc, confidence: root.cf },
    sop: list(root.sop, '$.sop').map((x, i) => ({
      id: x?.id,
      status: code(SOP_CODES, x?.s, `$.sop[${i}].s`),
      quote: quotes.get(x?.id) ?? '',
    })),
    delivery: list(root.d, '$.d').map((x, i) => {
      const status = code(DELIVERY_CODES, x?.st, `$.d[${i}].st`);
      const due = status === 'not_due' ? '' : productDue(people[x?.i]?.a, config);
      return {
        individualIndex: x?.i,
        // What is due comes from the age bands; the pack named is the fallback
        // when the age was never said.
        product: due || (status === 'delivered' ? (x?.pk ?? '') : ''),
        status,
        referralReason: x?.rr ?? null,
        referralQuote: x?.rq ?? null,
        refusalReason: x?.why ?? null,
        recipientName: x?.to ?? null,
        packGiven: x?.pk ?? null,
        absentQuote: x?.aw ?? null,
        photoHandover: x?.ho ?? false,
        giveQuote: x?.gq ?? null,
      };
    }),
    eligibility: list(root.e, '$.e').map((x) => ({
      individualIndex: x?.i,
      sick: x?.s ?? null,
      fever: x?.f ?? null,
      spaqRecently: x?.q ?? null,
    })),
    photos: { dosesSeen: root.ph?.n ?? null, unclear: root.ph?.u },
    hcmOutcome: root.o,
  };
  return parseModelOutput(JSON.stringify(expanded));
}

function codeFor<T extends Record<string, string>>(codes: T, value: string): keyof T {
  return Object.keys(codes).find((k) => codes[k] === value) as keyof T;
}

/** The compact form of a RawModelResult: what Claude would write for it. */
export function toCompact(raw: RawModelResult): CompactResult {
  return {
    h: {
      n: raw.household.headName,
      c: raw.household.memberCount,
      l: raw.household.landmark,
      fix: raw.household.memberCountCorrection,
    },
    p: raw.individuals.map((x) => ({
      n: x.name,
      h: x.isHead,
      a: x.ageYears,
      g: x.gender ? (codeFor(GENDER_CODES, x.gender) ?? null) : null,
      r: x.relationship,
    })),
    sc: raw.scenario.id,
    cf: raw.scenario.confidence,
    sop: raw.sop.map((x) => ({ id: x.id, s: codeFor(SOP_CODES, x.status) })),
    ev: raw.sop.filter((x) => x.quote).map((x) => ({ id: x.id, q: x.quote })),
    d: raw.delivery.map((x: RawDeliveryLine) => ({
      i: x.individualIndex,
      st: codeFor(DELIVERY_CODES, x.status),
      rr: x.referralReason,
      rq: x.referralQuote,
      why: x.refusalReason,
      to: x.recipientName,
      pk: x.packGiven,
      aw: x.absentQuote,
      ho: x.photoHandover ?? false,
      gq: x.giveQuote ?? null,
    })),
    e: raw.eligibility.map((x) => ({ i: x.individualIndex, s: x.sick, f: x.fever, q: x.spaqRecently })),
    ph: { n: raw.photos.dosesSeen, u: raw.photos.unclear },
    o: raw.hcmOutcome,
  };
}
