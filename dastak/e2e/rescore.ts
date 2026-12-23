/**
 * Re-checks a finished run from its saved records, without visiting again:
 * `node rescore.ts out/<run>`. Rewrites the run's summary.md and results.json checks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { evaluate, loadSopRules, passed, type VisitRecord } from './evaluate.ts';
import { JOBS } from './scenarios.ts';
import { summaryTable } from './summary.ts';

const dir = process.argv[2];
if (!dir || !fs.existsSync(path.join(dir, 'results.json'))) {
  console.error('usage: node rescore.ts out/<run>');
  process.exit(1);
}
const file = path.join(dir, 'results.json');
const run = JSON.parse(fs.readFileSync(file, 'utf8')) as { records: { record: VisitRecord }[] };
const rules = loadSopRules();
const visits = JOBS.flatMap((j) => j.visits);
const rows = run.records.map(({ record }) => {
  const checks = evaluate(visits.find((v) => v.id === record.id)!, record, rules);
  return { record, checks, pass: passed(checks) };
});
fs.writeFileSync(file, JSON.stringify({ ...run, records: rows }, null, 2));
fs.writeFileSync(path.join(dir, 'summary.md'), summaryTable(rows));
for (const r of rows) console.log(`[${r.record.id}] ${r.pass ? 'PASS' : 'FAIL'} ${r.checks.filter((c) => !c.pass && !c.info).map((c) => c.name).join('; ')}`);
