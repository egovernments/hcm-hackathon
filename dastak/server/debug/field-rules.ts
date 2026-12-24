/**
 * Which HCM fields are mandatory, and is each one filled?
 *
 * Pure functions over one HCM record as HCM returned it, driven by
 * `config/hcm-fields/<campaign>.json`. No HCM calls, no logging: the caller
 * fetches the records (`fields.ts`) and this file only reads them.
 */

import fs from 'node:fs';
import path from 'node:path';

import { loadTenantConfig } from '../../config';
import type { SentEntity } from '../db/visits';

export type FieldSource = 'HCM' | 'SMC campaign';

interface Condition {
  path: string;
  /** Names a list at the top of the config file, e.g. `noResourceStatuses`. */
  notInList?: string;
}

export interface FieldRule {
  path?: string;
  /** Mandatory as a group: one of these paths must have a value. */
  anyOf?: string[];
  sources?: FieldSource[];
  optional?: boolean;
  /** Applies only when this field (or something under it) is in the record. */
  ifPresent?: string;
  when?: Condition;
  cite: string;
}

export interface ChecklistQuestion {
  code: string;
  question: string;
  answerType: string;
  required: boolean;
  /** Shown, and so required, only when another answer has this value. */
  shownWhen?: { code: string; equals: string };
  /** How Dastak fills it when writing the task (`server/hcm/checklist.ts`). Absent: never written. */
  save?: { from?: string; invert?: boolean; whenSopCovered?: string[] };
}

export interface Checklist {
  id: string;
  name: string;
  appliesTo: 'child' | 'dosedChild';
  cite: string;
  questions: ChecklistQuestion[];
}

export interface FieldRules {
  common: FieldRule[];
  entities: Record<SentEntity, FieldRule[]>;
  checklists: Checklist[];
  [list: string]: unknown;
}

function rulesDir(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'config', 'hcm-fields'), // dist/server/debug -> app root
    path.resolve(__dirname, '..', '..', 'config', 'hcm-fields'), // running from source
    path.resolve(process.cwd(), 'config', 'hcm-fields'),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[0]!;
}

let cached: FieldRules | null = null;

/** The current tenant's campaign rules; the file is named by the tenant's `sop`. */
export function loadFieldRules(): FieldRules {
  if (cached) return cached;
  // The brain's tenant shape names the campaign file (`sop`); the base shape does not.
  const campaign = (loadTenantConfig() as { sop?: string }).sop;
  if (!campaign) throw new Error('tenant config has no "sop" key naming its campaign');
  const file = path.join(rulesDir(), `${campaign}.json`);
  cached = JSON.parse(fs.readFileSync(file, 'utf8')) as FieldRules;
  return cached;
}

// ---------------------------------------------------------------------------
// Flattening
// ---------------------------------------------------------------------------

export type Scalar = string | number | boolean | null;

export interface Leaf {
  path: string;
  /** Exactly as HCM returned it; an empty list or object is shown as `[]` or `{}`. */
  value: Scalar | [] | Record<string, never>;
}

function isAdditionalFieldList(value: unknown): value is Array<{ key: unknown; value: unknown }> {
  return (
    Array.isArray(value) &&
    value.every((v) => v !== null && typeof v === 'object' && 'key' in (v as object))
  );
}

/**
 * Every leaf of a record, in HCM's order. `additionalFields.fields` becomes
 * one `additionalFields[<key>]` row per entry, so a reader sees the key.
 */
export function flatten(record: unknown, prefix = ''): Leaf[] {
  if (record === null || typeof record !== 'object') {
    return [{ path: prefix, value: (record ?? null) as Scalar }];
  }
  if (Array.isArray(record)) {
    if (!record.length) return [{ path: prefix, value: [] }];
    return record.flatMap((item, i) => flatten(item, `${prefix}[${i}]`));
  }
  const entries = Object.entries(record as Record<string, unknown>);
  if (!entries.length) return [{ path: prefix, value: {} }];
  return entries.flatMap(([key, value]) => {
    const here = prefix ? `${prefix}.${key}` : key;
    if (key === 'fields' && prefix.endsWith('additionalFields') && isAdditionalFieldList(value)) {
      if (!value.length) return [{ path: here, value: [] as [] }];
      return value.map((f) => ({
        path: `${prefix}[${String(f.key)}]`,
        value: (f.value ?? null) as Scalar,
      }));
    }
    return flatten(value, here);
  });
}

// ---------------------------------------------------------------------------
// Classifying
// ---------------------------------------------------------------------------

function patternOf(rulePath: string): RegExp {
  const wildcardTail = rulePath.endsWith('.*');
  const body = (wildcardTail ? rulePath.slice(0, -2) : rulePath)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .split('\\[\\*\\]')
    .join('\\[[^\\]]+\\]');
  return new RegExp(`^${body}${wildcardTail ? '(\\.|\\[).+' : ''}$`);
}

function matches(rulePath: string, fieldPath: string): boolean {
  return patternOf(rulePath).test(fieldPath);
}

export function hasValue(value: Leaf['value'] | undefined): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/** True when `rulePath` (or any field under it) holds a value in the record. */
function present(leaves: Leaf[], rulePath: string): boolean {
  const exact = patternOf(rulePath);
  const under = patternOf(`${rulePath}.*`);
  return leaves.some((leaf) => (exact.test(leaf.path) || under.test(leaf.path)) && hasValue(leaf.value));
}

function applies(rule: FieldRule, leaves: Leaf[], rules: FieldRules): boolean {
  if (rule.ifPresent && !present(leaves, rule.ifPresent)) return false;
  if (rule.when) {
    const leaf = leaves.find((l) => l.path === rule.when!.path);
    const list = rule.when.notInList ? (rules[rule.when.notInList] as unknown[] | undefined) : undefined;
    if (list && leaf && list.includes(leaf.value)) return false;
  }
  return true;
}

export type Mandatory = 'Yes' | 'No' | 'Unconfirmed';

export interface FieldRow {
  path: string;
  value: Leaf['value'] | null;
  /** False for a mandatory field HCM did not return at all. */
  returned: boolean;
  mandatory: Mandatory;
  sources: FieldSource[];
  cite: string | null;
  /** `ok` mandatory and filled, `missing` mandatory and empty, null when optional or unconfirmed. */
  status: 'ok' | 'missing' | null;
}

/** A rule's member paths: its own path, or each path of its `anyOf`. */
function rulePaths(rule: FieldRule): string[] {
  return rule.anyOf ?? (rule.path ? [rule.path] : []);
}

function ruleFor(rules: FieldRule[], fieldPath: string): FieldRule | undefined {
  return rules.find((rule) => rulePaths(rule).some((p) => matches(p, fieldPath)));
}

/**
 * One row per field HCM returned, each marked against the rules, plus a row
 * for every mandatory field HCM did not return. Missing mandatory rows first.
 */
export function classify(entity: SentEntity, record: unknown, rules: FieldRules = loadFieldRules()): FieldRow[] {
  const leaves = flatten(record);
  const entityRules = [...(rules.entities[entity] ?? []), ...rules.common];

  const rows: FieldRow[] = leaves.map((leaf) => {
    const rule = ruleFor(entityRules, leaf.path);
    if (!rule) {
      return { path: leaf.path, value: leaf.value, returned: true, mandatory: 'Unconfirmed', sources: [], cite: null, status: null };
    }
    if (rule.optional || !applies(rule, leaves, rules)) {
      return { path: leaf.path, value: leaf.value, returned: true, mandatory: 'No', sources: [], cite: rule.cite, status: null };
    }
    const filled = rule.anyOf ? rule.anyOf.some((p) => present(leaves, p)) : hasValue(leaf.value);
    return {
      path: leaf.path,
      value: leaf.value,
      returned: true,
      mandatory: 'Yes',
      sources: rule.sources ?? [],
      cite: rule.cite,
      status: filled ? 'ok' : 'missing',
    };
  });

  // Mandatory fields HCM did not return at all, or returned only as parts.
  for (const rule of entityRules) {
    if (rule.optional || !rule.sources?.length || !applies(rule, leaves, rules)) continue;
    const paths = rulePaths(rule);
    if (paths.some((p) => p.includes('[*]') || p.endsWith('.*'))) continue; // per element, judged above
    const covered = rows.some((row) => paths.some((p) => row.path === p));
    if (covered) continue;
    // An object field (e.g. `name`) is filled when any part of it is.
    if (paths.some((p) => present(leaves, p))) continue;
    rows.push({
      path: paths.join(' or '),
      value: null,
      returned: false,
      mandatory: 'Yes',
      sources: rule.sources,
      cite: rule.cite,
      status: 'missing',
    });
  }

  return [...rows.filter((r) => r.status === 'missing'), ...rows.filter((r) => r.status !== 'missing')];
}

// ---------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------

export interface QuestionRow {
  code: string;
  question: string;
  answerType: string;
  /** Plain words: `Yes`, `No`, or `Yes, if <code> is <value>`. */
  required: string;
  answer: string | null;
  /** Where the answer was found, e.g. `task.additionalFields[ec1]`. Null when not saved. */
  savedIn: string | null;
  status: 'ok' | 'missing' | null;
}

/** An answer found for a question code, and where. */
export interface FoundAnswer {
  value: string;
  savedIn: string;
}

export function checklistRows(checklist: Checklist, answers: Map<string, FoundAnswer>): QuestionRow[] {
  return checklist.questions.map((q) => {
    const found = answers.get(q.code) ?? null;
    const gate = q.shownWhen ? answers.get(q.shownWhen.code)?.value : undefined;
    // A gated question counts as required unless its gate is answered otherwise.
    const required = q.required && (!q.shownWhen || gate === undefined || gate.toUpperCase() === q.shownWhen.equals);
    return {
      code: q.code,
      question: q.question,
      answerType: q.answerType,
      required: !q.required ? 'No' : q.shownWhen ? `Yes, if ${q.shownWhen.code} is ${q.shownWhen.equals}` : 'Yes',
      answer: found?.value ?? null,
      savedIn: found?.savedIn ?? null,
      status: required ? (found && found.value !== '' ? 'ok' : 'missing') : null,
    };
  });
}
