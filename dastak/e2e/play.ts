/** Plays one job's visits on one phone and collects what the back office shows for each. */
import path from 'node:path';
import type { BackOffice } from './checks.ts';
import { Phone, type Gps } from './driver.ts';
import { ENVIRONMENT_LINES, type CommandRecord, type VisitRecord } from './evaluate.ts';
import { cameraClip } from './media.ts';
import type { Job, Step, Visit } from './scenarios.ts';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Where one worker's doors go: a column of points, `stepM` apart, from its own base. */
export class Area {
  private slot = 0;
  private readonly base: Gps;
  constructor(base: Gps) {
    this.base = base;
  }
  /** About 55 m north per door: beyond the 30 m duplicate radius and the 10 m "too close" flag. */
  next(): Gps {
    const gps = { lat: +(this.base.lat + this.slot * 0.0005).toFixed(6), lng: this.base.lng };
    this.slot++;
    return gps;
  }
}

/**
 * Test GPS: about 2 km south of the office (the supervisor map centre,
 * 12.9372, 77.622), well clear of live testing. Three columns, about 450 m
 * apart; each run shifts all of them 36 m east, wrapping after 12 runs.
 */
export function areas(runNumber: number): Gps[] {
  const shift = (runNumber % 12) * 0.00033;
  return [0, 1, 2].map((k) => ({ lat: 12.918, lng: +(77.622 + k * 0.0042 + shift).toFixed(6) }));
}

/** Metres between two points (equirectangular: plenty for a few km). */
export function metres(a: Gps, b: Gps): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

export interface JobContext {
  baseUrl: string;
  outDir: string;
  runId: string;
  worker: number;
  area: Area;
  office: BackOffice;
  headless: boolean;
  log: (line: string) => void;
}

const isDone = (text: string) => /^dastak done$/i.test(text);

export async function runJob(job: Job, ctx: JobContext): Promise<{ records: VisitRecord[]; problems: string[] }> {
  const packs = [...new Set(job.visits.flatMap((v) => v.packs))];
  const clip = await cameraClip(path.join(ctx.outDir, 'cache'), `${ctx.runId}-${job.id}`, packs);
  const points: Record<string, Gps> = {};
  const householdIds: Record<string, string | null> = {};
  const records: VisitRecord[] = [];
  let gps = ctx.area.next();
  const phone = await Phone.open({
    baseUrl: ctx.baseUrl,
    gps,
    cameraClip: clip,
    audioDir: path.join(ctx.outDir, 'cache', 'audio'),
    headless: ctx.headless,
  });
  try {
    await phone.start(job.visits.find((v) => v.log)?.log);
    for (const [index, visit] of job.visits.entries()) {
      // Every later visit of a job is a new door, unless it returns to an earlier one.
      if (visit.samePointAs && points[visit.samePointAs]) gps = points[visit.samePointAs]!;
      else if (index > 0) gps = ctx.area.next();
      await phone.setGps(gps);
      points[visit.id] = gps;
      const record = await runVisit(phone, visit, job, ctx, gps, householdIds);
      householdIds[visit.id] =
        record.supervisor?.door?.hcmHouseholdId ?? record.hcm?.entities.household?.records[0]?.hcmId ?? null;
      records.push(record);
    }
  } finally {
    await phone.close();
  }
  return { records, problems: phone.problems };
}

async function runVisit(
  phone: Phone,
  visit: Visit,
  job: Job,
  ctx: JobContext,
  gps: Gps,
  householdIds: Record<string, string | null>,
): Promise<VisitRecord> {
  const openedAt = Date.now();
  const firstExchange = phone.exchanges.length;
  const firstProblem = phone.problems.length;
  const commands: CommandRecord[] = [];
  const notes: string[] = [];
  let visitOpenedAt = openedAt;

  const command = async (text: string, tag?: string): Promise<CommandRecord> => {
    const result = await phone.command(text);
    const lines = result.lines.map((l) => l.text);
    const answer = result.lines.find((l) => !/^Checking\.?$/.test(l.text) && !ENVIRONMENT_LINES.test(l.text));
    const record: CommandRecord = {
      ...(tag ? { tag } : {}),
      text,
      at: Math.round((result.endedAt - openedAt) / 100) / 10,
      reacted: result.reacted,
      lines,
      answerSeconds: answer ? Math.round((answer.at - result.endedAt) / 100) / 10 : null,
    };
    commands.push(record);
    ctx.log(`  [${visit.id}] ${text} -> ${lines.join(' | ') || '(nothing)'}${isDone(text) ? ` (${record.answerSeconds ?? '-'} s)` : ''}`);
    return record;
  };

  const lastDone = () => [...commands].reverse().find((c) => isDone(c.text));

  const run = async (steps: Step[]): Promise<void> => {
    for (const step of steps) {
      if ('w' in step) await phone.say('worker', step.w);
      else if ('m' in step) await phone.say('man', step.m);
      else if ('f' in step) await phone.say('woman', step.f);
      else if ('cmd' in step) {
        const answer = await command(step.cmd, step.tag);
        if (step.cmd === 'Dastak') visitOpenedAt = Date.now();
        // Points are spread beyond the duplicate radius; an earlier run may still be near.
        if (step.cmd === 'Dastak' && !visit.samePointAs && answer.lines.some((l) => /already visited near here/i.test(l))) {
          notes.push('Unexpected duplicate prompt (an earlier run nearby?): said Dastak new house.');
          await command('Dastak new house', 'newHouse');
        }
      } else if ('untilClear' in step) {
        for (let i = 1; i <= step.untilClear; i++) {
          const answer = await command('Dastak done', `done${i}`);
          if (answer.lines.some((l) => /All good/i.test(l))) break;
        }
      } else if ('padTo' in step) {
        const wait = step.padTo * 1000 - (Date.now() - visitOpenedAt);
        if (wait > 0) await sleep(wait);
      } else if ('wait' in step) await sleep(step.wait * 1000);
      else if ('answer' in step) {
        let from = Date.now() - 15_000;
        for (let asked = 0; asked < step.max; asked++) {
          await phone.waitQuiet();
          const recent = (await phone.saidSince(from)).map((l) => l.text).join(' ');
          const reply = step.answer.find((a) => new RegExp(a.when, 'i').test(recent));
          if (!reply) break;
          from = Date.now();
          ctx.log(`  [${visit.id}] asked /${reply.when}/`);
          if (reply.m) await phone.say('man', reply.m);
          if (reply.f) await phone.say('woman', reply.f);
          await sleep(1500);
        }
        await phone.waitQuiet();
      } else if ('ifBlocked' in step) {
        const done = lastDone();
        if (done && !done.lines.some((l) => /All good/i.test(l))) {
          notes.push('The first "Dastak done" was not all good, so the fix steps ran.');
          await run(step.ifBlocked);
        }
      } else if ('nextDoor' in step) {
        // The worker walks on: the next visit of the job stands at the next point (runJob).
      }
    }
  };

  ctx.log(`[${visit.id}] ${visit.title} (worker ${ctx.worker}, ${gps.lat}, ${gps.lng})`);
  try {
    await run(visit.steps);
    await phone.waitQuiet();
  } catch (error) {
    notes.push(`harness error: ${(error as Error).message.split('\n')[0]}`);
  }
  const durationSeconds = Math.round((Date.now() - openedAt) / 1000);
  const said = (await phone.saidSince(openedAt)).map((l) => ({ at: Math.round((l.at - openedAt) / 100) / 10, text: l.text }));
  const exchanges = phone.exchanges.slice(firstExchange);
  const sentId = exchanges
    .map((e) => e.sent as { visitId?: string; capture?: { visitId?: string } })
    .map((s) => s?.visitId ?? s?.capture?.visitId)
    .find(Boolean);
  const visitId = sentId ?? null;
  const saved = exchanges.some((e) => (e.endpoint === 'confirm' || e.endpoint === 'skip') && e.status === 200);

  const record: VisitRecord = {
    id: visit.id,
    title: visit.title,
    job: job.id,
    worker: ctx.worker,
    gps,
    durationSeconds,
    commands,
    said,
    exchanges,
    visitId,
    hcm: null,
    supervisor: null,
    householdIds: { ...householdIds },
    hcmIndividuals: [],
    logUploads: [],
    notes,
    problems: phone.problems.slice(firstProblem),
    sockets: phone.sockets
      .filter((e) => e.at >= openedAt)
      .map((e) => ({ at: Math.round((e.at - openedAt) / 100) / 10, event: e.event })),
  };

  if (saved && visitId) {
    try {
      record.hcm = await ctx.office.hcmVisit(visitId);
    } catch (error) {
      notes.push(`hcm-check: ${(error as Error).message}`);
    }
    try {
      for (let i = 0; i < 6; i++) {
        record.supervisor = await ctx.office.supervisorView(visitId);
        if (record.supervisor.door) break;
        await sleep(5000);
      }
    } catch (error) {
      notes.push(`supervisor: ${(error as Error).message}`);
    }
    if (visit.expect.excludes) {
      const refs = new Set((record.hcm?.entities.individual?.records ?? []).map((r) => r.clientReferenceId));
      try {
        const raw = await ctx.office.hcmRaw('individual');
        record.hcmIndividuals = raw.rows.filter((row) => refs.has(String(row.clientReferenceId))).map((row) => JSON.stringify(row));
        if (refs.size && !record.hcmIndividuals.length) notes.push('HCM individuals not found in the latest raw rows.');
      } catch (error) {
        notes.push(`hcm-raw: ${(error as Error).message}`);
      }
    }
  }
  if (visit.log && saved) {
    for (let i = 0; i < 10 && !phone.uploads.some((u) => u.at >= openedAt); i++) await sleep(2000);
    record.logUploads = phone.uploads.filter((u) => u.at >= openedAt).map((u) => u.body);
  }
  return record;
}
