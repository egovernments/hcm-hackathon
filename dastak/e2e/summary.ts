/** The results table for the report, from a run's records. Pure. */
import type { Check, VisitRecord } from './evaluate.ts';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

export function heardInOrder(record: VisitRecord, max = 400): string {
  const text = record.said
    .map((s) => s.text)
    .filter((t) => !/^(Screen may lock\.|Keep the screen on\.)$/.test(t))
    .join(' / ');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function doneSeconds(record: VisitRecord): string {
  const times = record.commands
    .filter((c) => /^dastak done$/i.test(c.text))
    .map((c) => (c.answerSeconds === null ? '-' : String(c.answerSeconds)));
  return times.join(', ') || '-';
}

export function hcmCell(record: VisitRecord): string {
  const hcm = record.hcm;
  if (!hcm) return record.exchanges.some((e) => e.endpoint === 'confirm' || e.endpoint === 'skip') ? 'not on check page' : 'nothing sent';
  const counts = Object.entries(hcm.entities)
    .filter(([, e]) => e.records.length)
    .map(([name, e]) => `${name} ${e.records.filter((r) => r.found).length}/${e.records.length}`);
  const tasks = [...new Set((hcm.entities.task?.records ?? []).map((t) => t.status).filter(Boolean))];
  return `${hcm.allFound ? 'all found' : 'MISSING'}: ${counts.join(', ')}${tasks.length ? `; task ${tasks.join(', ')}` : ''}`;
}

export function supervisorCell(record: VisitRecord): string {
  const door = record.supervisor?.door;
  if (!door) return record.supervisor ? 'no door' : '-';
  const flags = door.flags.map((f) => f.code).join(', ') || 'no flags';
  return `${door.status}; ${flags}; worker "${door.workerId}"${record.supervisor?.revisit ? '; on revisit list' : ''}`;
}

export function summaryTable(rows: { record: VisitRecord; checks: Check[]; pass: boolean }[]): string {
  const out = [
    '| Visit | Result | Failed checks | Heard, in order | Done → answer (s) | HCM | Supervisor |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const { record, checks, pass } of rows) {
    const failed = checks.filter((c) => !c.pass && !c.info).map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ''}`);
    out.push(
      `| ${record.id} ${cell(record.title)} | ${pass ? 'PASS' : 'FAIL'} | ${cell(failed.join('; ') || '-')} | ${cell(heardInOrder(record))} | ${doneSeconds(record)} | ${cell(hcmCell(record))} | ${cell(supervisorCell(record))} |`,
    );
  }
  return `${out.join('\n')}\n`;
}
