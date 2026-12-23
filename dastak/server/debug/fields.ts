/**
 * `GET /api/debug/hcm-fields?visitId=<id>` — what HCM holds for one visit,
 * field by field, against what is mandatory.
 *
 * Looks up every record the visit was pushed with (the same references the
 * Visits tab checks), then any checklist (service) records that reference
 * them. Read-only: only `_search` endpoints, through the one HCM client.
 * HCM fields only; nothing from Dastak's own record (no transcript, no
 * photo) is returned. A failed lookup is `lookup failed`; the log has the
 * step and status only.
 */

import type { Request, Response } from 'express';

import { getVisit, SENT_ENTITIES, type SentEntity, type StoredVisit } from '../db/visits';
import { HCM_PATHS } from '../hcm';
import { expectedRefs, LOOKUP_FAILED } from './check';
import {
  checklistRows,
  classify,
  hasValue,
  loadFieldRules,
  type FieldRow,
  type FieldRules,
  type FoundAnswer,
  type QuestionRow,
} from './field-rules';
import { ENTITY_SPECS, liveSearcher, recordsOf, safeLogDetail, type HcmSearcher } from './hcm-search';

/** References per search call; HCM's `limit` must cover them all. */
const CHUNK = 50;

type HcmRecord = Record<string, unknown>;

export interface RecordTable {
  entity: SentEntity;
  clientReferenceId: string;
  found: boolean;
  hcmId: string | null;
  missingCount: number;
  fields: FieldRow[];
}

export interface ChildChecklist {
  checklistId: string;
  name: string;
  /** The child's individual reference, e.g. `dastak-v1-i2`. */
  childRef: string;
  /** False when no answer to any question is in HCM. */
  saved: boolean;
  questions: QuestionRow[];
}

export interface ServiceTable {
  serviceId: string | null;
  definition: string | null;
  referenceId: string | null;
  questions: Array<{ code: string; required: string; answer: string | null; status: 'ok' | 'missing' | null }>;
}

export interface VisitFields {
  visitId: string;
  /** Entities whose search failed; their tables are absent, not empty. */
  lookupFailed: string[];
  records: RecordTable[];
  checklists: ChildChecklist[];
  /** Checklist (service) records in HCM that reference this visit's records. */
  services: ServiceTable[];
}

async function searchByRefs(
  hcm: HcmSearcher,
  entity: SentEntity,
  refs: string[],
): Promise<Map<string, HcmRecord>> {
  const out = new Map<string, HcmRecord>();
  const spec = ENTITY_SPECS[entity];
  for (let i = 0; i < refs.length; i += CHUNK) {
    const chunk = refs.slice(i, i + CHUNK);
    const body = await hcm.rawPost<unknown>(
      spec.path,
      { [spec.bodyKey]: { clientReferenceId: chunk } },
      `fields ${entity}`,
      { tenantId: hcm.tenantId, limit: chunk.length, offset: 0, includeDeleted: false },
    );
    for (const record of recordsOf(body, entity)) {
      if (typeof record.clientReferenceId === 'string') out.set(record.clientReferenceId, record);
    }
  }
  return out;
}

interface ServiceRecord {
  id?: string;
  serviceDefId?: string;
  referenceId?: string;
  attributes?: Array<{ attributeCode?: string; value?: unknown }>;
}

interface ServiceDefinition {
  id?: string;
  code?: string;
  attributes?: Array<{ code?: string; required?: boolean }>;
}

async function searchServices(hcm: HcmSearcher, referenceIds: string[]): Promise<ServiceRecord[]> {
  const out: ServiceRecord[] = [];
  for (let i = 0; i < referenceIds.length; i += CHUNK) {
    const body = await hcm.rawPost<{ Services?: ServiceRecord[] }>(
      HCM_PATHS.serviceSearch,
      { ServiceCriteria: { tenantId: hcm.tenantId, referenceIds: referenceIds.slice(i, i + CHUNK) }, Pagination: { limit: 1000, offset: 0 } },
      'fields service',
    );
    out.push(...(body?.Services ?? []));
  }
  return out;
}

async function searchDefinitions(hcm: HcmSearcher, ids: string[]): Promise<Map<string, ServiceDefinition>> {
  if (!ids.length) return new Map();
  const body = await hcm.rawPost<{ ServiceDefinitions?: ServiceDefinition[] }>(
    HCM_PATHS.serviceDefinitionSearch,
    { ServiceDefinitionCriteria: { tenantId: hcm.tenantId, ids }, Pagination: { limit: ids.length, offset: 0 } },
    'fields service definition',
  );
  return new Map((body?.ServiceDefinitions ?? []).map((d) => [d.id ?? '', d]));
}

function answerText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>;
    if ('value' in v) return answerText(v.value);
    return JSON.stringify(value);
  }
  return String(value);
}

function additionalField(record: HcmRecord | undefined, key: string): string | null {
  const fields = (record?.additionalFields as { fields?: Array<{ key?: string; value?: unknown }> } | null)?.fields;
  const hit = fields?.find((f) => f.key === key);
  return hit ? answerText(hit.value) : null;
}

/** `dastak-v1-pb2` → 2: which child a beneficiary, task or referral belongs to. */
function childIndex(ref: string): string | null {
  return /-(?:pb|pt|r|i)(\d+)$/.exec(ref)?.[1] ?? null;
}

function siblingRef(ref: string, suffix: string): string {
  return ref.replace(/-(?:pb|pt|r|i)\d+$/, `-${suffix}${childIndex(ref)}`);
}

/** Per child, each campaign checklist with whatever answers HCM holds for it. */
function childChecklists(
  rules: FieldRules,
  refs: Record<SentEntity, string[]>,
  found: Map<SentEntity, Map<string, HcmRecord>>,
  services: ServiceRecord[],
): ChildChecklist[] {
  const out: ChildChecklist[] = [];
  for (const beneficiaryRef of refs.beneficiary) {
    if (childIndex(beneficiaryRef) === null) continue;
    const childRef = siblingRef(beneficiaryRef, 'i');
    const taskRef = siblingRef(beneficiaryRef, 'pt');
    const task = found.get('task')?.get(taskRef);
    // A referred child has no task: Dastak puts its eligibility answers on the referral.
    const referral = found.get('referral')?.get(siblingRef(beneficiaryRef, 'r'));
    const childIds = new Set(
      [beneficiaryRef, childRef, taskRef]
        .flatMap((ref) => SENT_ENTITIES.map((e) => found.get(e)?.get(ref)))
        .flatMap((r) => (r ? [r.clientReferenceId, r.id] : []))
        .filter((v): v is string => typeof v === 'string'),
    );
    for (const ref of [beneficiaryRef, childRef, taskRef]) childIds.add(ref);
    const childServices = services.filter((s) => s.referenceId && childIds.has(s.referenceId));

    for (const checklist of rules.checklists) {
      if (checklist.appliesTo === 'dosedChild' && task?.status !== 'ADMINISTRATION_SUCCESS') continue;
      const answers = new Map<string, FoundAnswer>();
      for (const q of checklist.questions) {
        const fromTask = additionalField(task, q.code);
        if (fromTask !== null) {
          answers.set(q.code, { value: fromTask, savedIn: `task.additionalFields[${q.code}]` });
          continue;
        }
        const fromReferral = additionalField(referral, q.code);
        if (fromReferral !== null) {
          answers.set(q.code, { value: fromReferral, savedIn: `referral.additionalFields[${q.code}]` });
          continue;
        }
        for (const s of childServices) {
          const attr = s.attributes?.find((a) => a.attributeCode === q.code);
          const value = attr ? answerText(attr.value) : null;
          if (value !== null) {
            answers.set(q.code, { value, savedIn: `service ${s.id ?? ''}`.trim() });
            break;
          }
        }
      }
      out.push({
        checklistId: checklist.id,
        name: checklist.name,
        childRef,
        saved: answers.size > 0,
        questions: checklistRows(checklist, answers),
      });
    }
  }
  return out;
}

function serviceTables(services: ServiceRecord[], definitions: Map<string, ServiceDefinition>): ServiceTable[] {
  return services.map((s) => {
    const def = s.serviceDefId ? definitions.get(s.serviceDefId) : undefined;
    const codes = new Set([
      ...(def?.attributes ?? []).map((a) => a.code ?? ''),
      ...(s.attributes ?? []).map((a) => a.attributeCode ?? ''),
    ]);
    codes.delete('');
    return {
      serviceId: s.id ?? null,
      definition: def?.code ?? s.serviceDefId ?? null,
      referenceId: s.referenceId ?? null,
      questions: [...codes].map((code) => {
        const required = def?.attributes?.find((a) => a.code === code)?.required;
        const answer = answerText(s.attributes?.find((a) => a.attributeCode === code)?.value);
        return {
          code,
          required: required === undefined ? 'Unconfirmed' : required ? 'Yes' : 'No',
          answer,
          status: required ? (answer !== null && answer !== '' ? 'ok' : 'missing') : null,
        };
      }),
    };
  });
}

export async function visitFields(hcm: HcmSearcher, visit: StoredVisit, rules: FieldRules = loadFieldRules()): Promise<VisitFields> {
  const refs = expectedRefs(visit);
  const found = new Map<SentEntity, Map<string, HcmRecord>>();
  const lookupFailed: string[] = [];

  await Promise.all(
    SENT_ENTITIES.map(async (entity) => {
      if (!refs[entity].length) return found.set(entity, new Map());
      try {
        found.set(entity, await searchByRefs(hcm, entity, [...new Set(refs[entity])]));
      } catch (err) {
        console.error(`hcm-fields ${entity}: ${safeLogDetail(err)}`);
        lookupFailed.push(entity);
      }
    }),
  );

  const records: RecordTable[] = [];
  for (const entity of SENT_ENTITIES) {
    const hits = found.get(entity);
    if (!hits) continue;
    for (const ref of refs[entity]) {
      const record = hits.get(ref);
      const fields = record ? classify(entity, record, rules) : [];
      records.push({
        entity,
        clientReferenceId: ref,
        found: Boolean(record),
        hcmId: typeof record?.id === 'string' ? record.id : null,
        missingCount: fields.filter((f) => f.status === 'missing').length,
        fields,
      });
    }
  }

  // Checklist (service) records: referenced by any of this visit's records,
  // by the reference Dastak sent or by the id HCM gave it.
  const referenceIds = [
    ...new Set(
      [...SENT_ENTITIES.flatMap((e) => refs[e].map((clientReferenceId) => ({ clientReferenceId }) as HcmRecord)),
        ...[...found.values()].flatMap((m) => [...m.values()])]
        .flatMap((r) => [r.clientReferenceId, r.id])
        .filter((v): v is string => typeof v === 'string' && hasValue(v)),
    ),
  ];
  let services: ServiceRecord[] = [];
  let definitions = new Map<string, ServiceDefinition>();
  try {
    services = referenceIds.length ? await searchServices(hcm, referenceIds) : [];
    definitions = await searchDefinitions(hcm, [...new Set(services.map((s) => s.serviceDefId ?? '').filter(Boolean))]);
  } catch (err) {
    console.error(`hcm-fields service: ${safeLogDetail(err)}`);
    lookupFailed.push('service');
  }

  return {
    visitId: visit.visitId,
    lookupFailed,
    records,
    checklists: childChecklists(rules, refs, found, services),
    services: serviceTables(services, definitions),
  };
}

export interface FieldsDeps {
  searcher: () => HcmSearcher | null;
  visit: (visitId: string) => StoredVisit | null | Promise<StoredVisit | null>;
}

export function fieldsHandler(deps: FieldsDeps = { searcher: liveSearcher, visit: getVisit }) {
  return async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const visitId = typeof req.query.visitId === 'string' ? req.query.visitId : '';
    if (!visitId || visitId.length > 200) {
      res.status(400).json({ error: 'visitId required' });
      return;
    }
    const hcm = deps.searcher();
    if (!hcm) {
      res.status(503).json({ error: LOOKUP_FAILED });
      return;
    }
    try {
      const visit = await deps.visit(visitId);
      if (!visit) {
        res.status(404).json({ error: 'visit not found' });
        return;
      }
      res.json(await visitFields(hcm, visit));
    } catch (err) {
      console.error(`hcm-fields: ${safeLogDetail(err)}`);
      res.status(502).json({ error: LOOKUP_FAILED });
    }
  };
}
