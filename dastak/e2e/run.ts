/**
 * The agent end-to-end run: `npm --prefix e2e run e2e` from dastak/.
 *
 *   --only D1,D8   only the jobs holding these visits (D4 always runs with D1)
 *   --workers 3    phones at once (default 3); drops to 2 on a 429 or a refused voice stream
 *   --headed       show the browsers
 *   --url <site>   default https://dastak-spare2.hack.digit.org
 *
 * Hits live services (ElevenLabs, the brain, HCM): never run it in CI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackOffice } from './checks.ts';
import { loadSecrets } from './env.ts';
import { evaluate, loadSopRules, passed, reminderMode, type Check, type VisitRecord } from './evaluate.ts';
import { Area, areas, runJob } from './play.ts';
import { JOBS, MAX_VISITS, type Job } from './scenarios.ts';
import { summaryTable } from './summary.ts';

if (process.env.CI) {
  console.error('The e2e run hits live services and never runs in CI.');
  process.exit(1);
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const baseUrl = option('url') ?? 'https://dastak-spare2.hack.digit.org';
const only = option('only')?.split(',').map((s) => s.trim().toUpperCase());
let limit = Math.max(1, Math.min(3, Number(option('workers') ?? 3)));
const headless = !args.includes('--headed');

const here = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.join(here, 'out');
fs.mkdirSync(outRoot, { recursive: true });

// A run number moves every run's doors about 36 m east, so a re-run never stands on an earlier run's doors.
const counterFile = path.join(outRoot, 'run-counter');
const runNumber = fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) + 1 : 0;
fs.writeFileSync(counterFile, String(runNumber));
const runId = `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}-r${runNumber}`;
const outDir = path.join(outRoot, runId);
fs.mkdirSync(outDir, { recursive: true });

const AREAS = areas(runNumber);

const jobs: Job[] = only ? JOBS.filter((j) => j.visits.some((v) => only.includes(v.id.toUpperCase()))) : JOBS;
const visitCount = jobs.reduce((n, j) => n + j.visits.length, 0);
if (visitCount > MAX_VISITS) {
  console.error(`${visitCount} visits is over the cap of ${MAX_VISITS}.`);
  process.exit(1);
}

const lines: string[] = [];
const log = (line: string) => {
  lines.push(line);
  console.log(line);
};

const office = new BackOffice(baseUrl, loadSecrets());
await office.login();
const rules = loadSopRules();

const queue = [...jobs];
const records: { record: VisitRecord; checks: Check[]; pass: boolean }[] = [];
const runProblems: string[] = [];
const started = Date.now();
log(`Run ${runId}: ${visitCount} visits in ${jobs.length} jobs, ${limit} workers, ${baseUrl}`);

async function worker(index: number): Promise<void> {
  const area = new Area(AREAS[index]!);
  while (queue.length) {
    if (index >= limit) return;
    const job = queue.shift()!;
    try {
      const { records: done, problems } = await runJob(job, {
        baseUrl,
        outDir: outRoot,
        runId,
        worker: index + 1,
        area,
        office,
        headless,
        log,
      });
      for (const record of done) {
        const visit = job.visits.find((v) => v.id === record.id)!;
        const checks = evaluate(visit, record, rules);
        const pass = passed(checks);
        records.push({ record, checks, pass });
        log(`[${record.id}] ${pass ? 'PASS' : 'FAIL'} ${checks.filter((c) => !c.pass && !c.info).map((c) => c.name).join('; ')}`);
        fs.writeFileSync(path.join(outDir, `${record.id}.json`), JSON.stringify({ record, checks, pass }, null, 2));
      }
      const refused = problems.filter((p) => /429|voice token/.test(p));
      if (refused.length && limit > 2) {
        limit = 2;
        runProblems.push(`Dropped to 2 workers after: ${refused.join(', ')}`);
        log(`Dropping to 2 workers: ${refused.join(', ')}`);
      }
    } catch (error) {
      runProblems.push(`job ${job.id}: ${(error as Error).message.split('\n')[0]}`);
      log(`[${job.id}] job failed: ${(error as Error).message.split('\n')[0]}`);
    }
  }
}

await Promise.all([0, 1, 2].map((i) => worker(i)));

const order = JOBS.flatMap((j) => j.visits.map((v) => v.id));
records.sort((a, b) => order.indexOf(a.record.id) - order.indexOf(b.record.id));
const minutes = Math.round((Date.now() - started) / 6000) / 10;
const mode = records.find((r) => r.record.commands.some((c) => /more reminders?/i.test(c.lines.join(' '))))
  ? 'batched'
  : records.length
    ? reminderMode(records[0]!.record)
    : 'top-two';
fs.writeFileSync(
  path.join(outDir, 'results.json'),
  JSON.stringify({ runId, baseUrl, minutes, workers: limit, runProblems, reminderMode: mode, records }, null, 2),
);
fs.writeFileSync(path.join(outDir, 'summary.md'), summaryTable(records));
fs.writeFileSync(path.join(outDir, 'run.log'), lines.join('\n'));
const failed = records.filter((r) => !r.pass).length;
log(`Done in ${minutes} min: ${records.length - failed} passed, ${failed} failed. Results in ${outDir}`);
