/**
 * Pure: turns one visit's record into pass/fail checks. Nothing here talks to
 * a service, so every rule is unit-tested offline (evaluate.test.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CheckedVisit, SupervisorView } from './checks.ts';
import type { Exchange } from './driver.ts';
import type { Visit } from './scenarios.ts';

// ---------------------------------------------------------------------------
// The SOP rules, from the app's own config
// ---------------------------------------------------------------------------

export interface SopRule {
  id: string;
  scenario: string;
  item: string;
  spoken: string;
  blocking: boolean;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const SOP_FILE = path.resolve(here, '../config/sops/smc.json');

export function loadSopRules(file = SOP_FILE): SopRule[] {
  const sop = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    scenarios: {
      id: string;
      requiredActions: { id: string; item: string; spoken: string; ifMissed: string }[];
      messages: { id: string; item: string; spoken: string; ifMissed: string }[];
    }[];
  };
  return sop.scenarios.flatMap((s) =>
    [...s.requiredActions, ...s.messages].map((step) => ({
      id: step.id,
      scenario: s.id,
      item: step.item,
      spoken: step.spoken,
      blocking: step.ifMissed === 'blocking',
    })),
  );
}

export const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A spoken template ("watch {child} take today's dose.") as a pattern over normalised text. */
export function templatePattern(template: string): RegExp {
  const parts = template.split(/\{[a-z]+\}/i).map((p) => norm(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(parts.filter(Boolean).join('.{1,60}?'));
}

export const spokenRule = (rule: SopRule, line: string): boolean => templatePattern(rule.spoken).test(norm(line));

// ---------------------------------------------------------------------------
// The record of one visit
// ---------------------------------------------------------------------------

export interface CommandRecord {
  tag?: string;
  text: string;
  /** Seconds since the visit opened. */
  at: number;
  reacted: boolean;
  /** What the earphone said in answer, in order. */
  lines: string[];
  /** Seconds from the end of the command to the first line that is not "Checking". */
  answerSeconds: number | null;
}

export interface VisitResultLike {
  individuals: { name: string }[];
  delivery: { individualIndex: number; status: string; packGiven?: string; product?: string }[];
  sop: { item: string; status: string }[];
  gaps: { spoken: string; blocking: boolean }[];
  hcmOutcome: string;
  allClear: boolean;
  summarySpoken: string;
  household?: { headName?: string; memberCount?: number };
}

export interface VisitRecord {
  id: string;
  title: string;
  job: string;
  worker: number;
  gps: { lat: number; lng: number };
  durationSeconds: number;
  commands: CommandRecord[];
  /** Everything the earphone said during the visit: seconds since it opened, and the line. */
  said: { at: number; text: string }[];
  exchanges: Exchange[];
  visitId: string | null;
  hcm: CheckedVisit | null;
  supervisor: SupervisorView | null;
  /** The household HCM id of each visit in the job, by scenario id. */
  householdIds: Record<string, string | null>;
  /** HCM's individual rows written by this visit, as JSON text, for the excludes check. */
  hcmIndividuals: string[];
  /** The test-log uploads made for this visit, as JSON text. */
  logUploads: string[];
  notes: string[];
  problems: string[];
  /** The voice line during the visit: seconds since it opened, and the event. */
  sockets?: { at: number; event: string }[];
}

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
  /** Recorded, never a failure (reminder batching before PR #251 is live). */
  info?: boolean;
}

/** Lines that come from the headless browser, not the app's behaviour at a door. */
export const ENVIRONMENT_LINES = /^(Screen may lock\.|Keep the screen on\.)$/;

const results = (record: VisitRecord): VisitResultLike[] =>
  record.exchanges
    .filter((e) => e.endpoint === 'analyse' && e.status === 200 && e.body && Array.isArray((e.body as VisitResultLike).gaps))
    .map((e) => e.body as VisitResultLike);

const allSaid = (record: VisitRecord) => record.said.map((s) => s.text).filter((t) => !ENVIRONMENT_LINES.test(t));

/** Joined into sentences as the worker hears them: the earphone speaks one sentence at a time. */
const joined = (lines: string[]) => lines.join(' ');

/** Every pattern found in `text`, in order. */
export function inOrder(text: string, patterns: string[]): { pass: boolean; missing: string | null } {
  let from = 0;
  for (const pattern of patterns) {
    const match = new RegExp(pattern, 'i').exec(text.slice(from));
    if (!match) return { pass: false, missing: pattern };
    from += match.index + match[0].length;
  }
  return { pass: true, missing: null };
}

function savedKind(record: VisitRecord): 'visit' | 'skip' | 'none' {
  const ok = (endpoint: string) => record.exchanges.some((e) => e.endpoint === endpoint && e.status === 200);
  if (ok('confirm')) return 'visit';
  if (ok('skip')) return 'skip';
  return 'none';
}

/** The reminder lines spoken on each "Dastak done", from the commands' answers. */
export function reminderRounds(record: VisitRecord): string[][] {
  return record.commands.filter((c) => /dastak done/i.test(c.text)).map((c) => c.lines);
}

export function reminderMode(record: VisitRecord): 'batched' | 'top-two' {
  return allSaid(record).some((l) => /more reminders?\b/i.test(l)) ? 'batched' : 'top-two';
}

export function evaluate(visit: Visit, record: VisitRecord, rules: SopRule[]): Check[] {
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail?: string, info?: boolean) =>
    checks.push({ name, pass, ...(detail ? { detail } : {}), ...(info ? { info } : {}) });
  const { expect } = visit;
  const said = joined(allSaid(record));
  const analysed = results(record);
  const first = analysed[0];
  const last = analysed[analysed.length - 1];
  const rule = (id: string) => rules.find((r) => r.id === id);

  for (const command of record.commands) {
    if (!command.reacted) add(`"${command.text}" got an answer`, false, 'no line and no state change within 20 s');
  }

  add(`saved as ${expect.saved}`, savedKind(record) === expect.saved, `saved: ${savedKind(record)}`);

  if (expect.lines) {
    const { pass, missing } = inOrder(said, expect.lines);
    add('spoken in order', pass, missing ? `not heard: /${missing}/` : undefined);
  }
  for (const pattern of expect.notLines ?? []) {
    const hit = new RegExp(pattern, 'i').exec(said);
    add(`never said /${pattern}/`, !hit, hit ? `heard: "${hit[0]}"` : undefined);
  }
  for (const [tag, patterns] of Object.entries(expect.after ?? {})) {
    const command = record.commands.find((c) => c.tag === tag);
    if (!command) {
      add(`answer to ${tag}`, false, 'command not reached');
      continue;
    }
    const text = joined(command.lines.filter((l) => !ENVIRONMENT_LINES.test(l)));
    const { pass, missing } = inOrder(text, patterns);
    add(`answer to ${tag}`, pass, missing ? `not heard: /${missing}/ in "${text.slice(0, 200)}"` : undefined);
  }

  if (expect.hcmOutcome && last) add(`hcmOutcome ${expect.hcmOutcome}`, last.hcmOutcome === expect.hcmOutcome, `got ${last.hcmOutcome}`);

  for (const want of expect.delivery ?? []) {
    const source = last;
    const index = source?.individuals.findIndex((p) => new RegExp(want.name, 'i').test(p.name)) ?? -1;
    const line = source?.delivery.find((d) => d.individualIndex === index);
    const statusOk = !!line && line.status === want.status;
    const packOk = !want.packGiven || norm(line?.packGiven ?? line?.product ?? '') === norm(want.packGiven);
    add(
      `delivery ${want.name}: ${want.status}${want.packGiven ? `, ${want.packGiven}` : ''}`,
      statusOk && packOk,
      line ? `got ${line.status}${line.packGiven ? `, ${line.packGiven}` : ''}` : index < 0 ? 'child not in result' : 'no delivery line',
    );
  }

  // SOP rules, against the analyse response (sop[] and gaps[]), not only the earphone.
  for (const id of expect.sopMissed ?? []) {
    const r = rule(id);
    if (!r) {
      add(`SOP ${id} exists in smc.json`, false);
      continue;
    }
    const check = first?.sop.find((s) => norm(s.item) === norm(r.item));
    add(`SOP ${id}: reported not covered`, !!check && check.status !== 'covered', check ? `status ${check.status}` : 'not in sop[]');
    const gaps = analysed.flatMap((a) => a.gaps);
    const gap = gaps.find((g) => spokenRule(r, g.spoken));
    add(
      `SOP ${id}: gap ${r.blocking ? '(blocking)' : '(advisory)'}`,
      !!gap && gap.blocking === r.blocking,
      gap ? `"${gap.spoken}" blocking=${gap.blocking}` : 'no matching gap in any round',
    );
  }
  for (const id of expect.sopCovered ?? []) {
    const r = rule(id);
    const check = r && last?.sop.find((s) => norm(s.item) === norm(r.item));
    add(`SOP ${id}: covered`, check?.status === 'covered', check ? `status ${check.status}` : 'not in sop[]');
  }

  if (expect.reminders) {
    const mode = reminderMode(record);
    add(`reminder behaviour: ${mode}`, true, undefined, true);
    const advisories = (expect.sopMissed ?? []).map(rule).filter((r): r is SopRule => !!r && !r.blocking);
    const counts = advisories.map((r) => ({
      id: r.id,
      times: allSaid(record).filter((l) => spokenRule(r, l)).length,
    }));
    for (const { id, times } of counts) {
      add(`reminder ${id} spoken once`, mode === 'batched' ? times === 1 : times <= 1, `spoken ${times}x`, mode !== 'batched' && times === 0);
    }
    add('ended with All good', /All good/i.test(said), undefined, mode !== 'batched');
  }

  if (expect.task) {
    const tasks = record.hcm?.entities.task?.records ?? [];
    add(
      `HCM task ${expect.task}`,
      tasks.length > 0 && tasks.every((t) => t.status === expect.task),
      tasks.length ? tasks.map((t) => t.status ?? 'none').join(', ') : 'no task found',
    );
  }
  for (const entity of expect.entities ?? []) {
    const records = record.hcm?.entities[entity]?.records ?? [];
    add(`HCM ${entity} found`, records.length > 0 && records.every((r) => r.found), `${records.filter((r) => r.found).length}/${records.length} found`);
  }
  if (expect.saved !== 'none') add('HCM check: all records found', !!record.hcm?.allFound, record.hcm ? undefined : 'visit not on the check page');
  if (expect.saved === 'none') {
    const writes = record.exchanges.filter((e) => e.endpoint !== 'duplicate');
    add('nothing sent to the server', writes.length === 0, writes.map((e) => e.endpoint).join(', ') || undefined);
  }
  if (expect.sameHouseholdAs) {
    const before = record.householdIds[expect.sameHouseholdAs];
    const sentHouseholds = record.hcm?.entities.household?.records ?? [];
    const now = record.supervisor?.door?.hcmHouseholdId ?? null;
    add('no new household written', sentHouseholds.every((h) => h.hcmId === before), `${sentHouseholds.length} household ref(s) sent`);
    add(`same HCM household as ${expect.sameHouseholdAs}`, !!before && now === before, `before ${before ?? 'none'}, now ${now ?? 'none'}`);
  }

  if (expect.saved !== 'none') {
    const door = record.supervisor?.door;
    add('supervisor: door on the map', !!door && door.lat !== null, door ? `at ${door.lat}, ${door.lng}` : 'not on the day view');
    add('supervisor: worker id agent-e2e', door?.workerId === 'agent-e2e', door ? `workerId "${door.workerId}"` : undefined);
    const codes = new Set(door?.flags.map((f) => f.code) ?? []);
    for (const code of expect.flags ?? []) add(`supervisor flag ${code}`, codes.has(code), `flags: ${[...codes].join(', ') || 'none'}`);
    for (const code of expect.noFlags ?? []) add(`no supervisor flag ${code}`, !codes.has(code), `flags: ${[...codes].join(', ') || 'none'}`);
    if (codes.size && door?.status !== 'clean') {
      add('supervisor: on the revisit list', !!record.supervisor?.revisit, undefined, true);
    }
  }

  if (expect.excludes) {
    const words = expect.excludes;
    // The SOP's own fixed wording ("is the child well, any fever") is not speech from the door.
    const items = rules.map((r) => r.item);
    const found = (label: string, raw: string) => {
      const text = items.reduce((t, item) => t.split(item).join(' '), raw);
      const hits = words.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
      add(`no earlier speech in ${label}`, hits.length === 0, hits.length ? `contains: ${hits.join(', ')}` : undefined);
    };
    found(
      'transcript',
      record.exchanges
        .filter((e) => e.endpoint === 'analyse')
        .map((e) => String((e.sent as { transcript?: string })?.transcript ?? ''))
        .join(' '),
    );
    found('analyse result', analysed.map((a) => JSON.stringify(a)).join(' '));
    found('confirm request', JSON.stringify(record.exchanges.filter((e) => e.endpoint === 'confirm').map((e) => e.sent)));
    found('HCM individuals', record.hcmIndividuals.join(' '));
    found('supervisor card', JSON.stringify(record.supervisor ?? {}));
    if (record.logUploads.length) found('test log upload', record.logUploads.join(' '));
    else add('test log upload seen', false, 'no upload captured', true);
  }

  return checks;
}

export const passed = (checks: Check[]): boolean => checks.every((c) => c.pass || c.info);
