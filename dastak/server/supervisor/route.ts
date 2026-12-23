/**
 * The supervisor page and its API, behind `SUPERVISOR_PASSCODE`.
 *
 *   GET /supervisor                  the page (holds no data itself)
 *   GET /api/supervisor/session      204 when the passcode is right
 *   GET /api/supervisor/live         today's flagged visits, critical first
 *   GET /api/supervisor/day?date=    counts, targets, revisit list and map
 *
 * Unset passcode = the whole thing answers 404, as if it did not exist. The
 * passcode travels in the `x-supervisor-passcode` header on every call, never
 * in a URL where it would land in an access log.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

import express, { type NextFunction, type Request, type Response } from 'express';

import { WEB_ROOT } from '../paths';
import { loadBuildings } from './buildings';
import { loadSupervisorConfig, localDay } from './config';
import { flaggedVisits } from './flags';
import { dayView, liveItems } from './report';
import { dayOf, evidenceOnDays } from './store';

export const PASSCODE_HEADER = 'x-supervisor-passcode';

/** Wrong guesses allowed per address in a window, before 429. */
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;
const failures = new Map<string, { count: number; since: number }>();

/** The passcode, or null when the page is disabled. */
export function supervisorPasscode(): string | null {
  return process.env.SUPERVISOR_PASSCODE?.trim() || null;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Constant-time: hashing first makes the lengths equal. */
export function passcodeMatches(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

/** Test seam. */
export function clearPasscodeFailures(): void {
  failures.clear();
}

function disabled(res: Response): void {
  res.status(404).type('text/plain').send('Not found');
}

function requirePasscode(req: Request, res: Response, next: NextFunction): void {
  res.set('cache-control', 'no-store');
  const expected = supervisorPasscode();
  if (!expected) return disabled(res);

  const who = req.ip ?? 'unknown';
  const now = Date.now();
  const record = failures.get(who);
  if (record && now - record.since > FAILURE_WINDOW_MS) failures.delete(who);
  if ((failures.get(who)?.count ?? 0) >= MAX_FAILURES) {
    res.status(429).json({ error: 'Too many wrong passcodes. Try again later.' });
    return;
  }

  const given = req.get(PASSCODE_HEADER) ?? '';
  if (!given || !passcodeMatches(given, expected)) {
    const current = failures.get(who) ?? { count: 0, since: now };
    failures.set(who, { count: current.count + 1, since: current.since });
    res.status(401).json({ error: 'Wrong passcode' });
    return;
  }
  failures.delete(who);
  next();
}

/** YYYY-MM-DD, the given number of days before. */
export function daysBefore(day: string, count: number): string[] {
  const noon = Date.parse(`${day}T12:00:00Z`);
  return Array.from({ length: count + 1 }, (_, i) => new Date(noon - i * 86_400_000).toISOString().slice(0, 10));
}

function today(): string {
  return localDay(new Date(), loadSupervisorConfig().timezone);
}

function liveHandler(_req: Request, res: Response): void {
  const config = loadSupervisorConfig();
  const day = today();
  const window = evidenceOnDays(daysBefore(day, config.rules.doorway_reused.lookbackDays!));
  const flagged = flaggedVisits(
    window.filter((e) => dayOf(e, config.timezone) === day),
    window,
    config,
  );
  res.json({ day, refreshSeconds: config.liveRefreshSeconds, items: liveItems(flagged, config) });
}

async function dayHandler(req: Request, res: Response): Promise<void> {
  const config = loadSupervisorConfig();
  const asked = typeof req.query['date'] === 'string' ? req.query['date'] : '';
  if (asked && !/^\d{4}-\d{2}-\d{2}$/.test(asked)) {
    res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    return;
  }
  const day = asked || today();
  const window = evidenceOnDays(daysBefore(day, config.rules.doorway_reused.lookbackDays!));
  const onDay = window.filter((e) => dayOf(e, config.timezone) === day);
  const buildings = await loadBuildings(config.map);
  res.json(dayView(day, onDay, window, buildings, config));
}

/** Mount the page and the API. Call before the static handler, so a disabled page is a 404. */
export function mountSupervisor(app: express.Express): void {
  const page = path.join(WEB_ROOT, 'supervisor', 'index.html');
  app.get(['/supervisor', '/supervisor/', '/supervisor/index.html'], (_req, res) => {
    if (!supervisorPasscode()) return disabled(res);
    res.set('cache-control', 'no-store').sendFile(page);
  });
  // The page's scripts: also hidden while the page is disabled.
  app.use('/supervisor', (_req, res, next) => (supervisorPasscode() ? next() : disabled(res)));

  const api = express.Router();
  api.use(requirePasscode);
  api.get('/session', (_req, res) => {
    res.status(204).end();
  });
  api.get('/live', liveHandler);
  api.get('/day', (req, res, next) => {
    dayHandler(req, res).catch(next);
  });
  app.use('/api/supervisor', api);
}
