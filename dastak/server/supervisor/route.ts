/**
 * The supervisor page and its API, behind `SUPERVISOR_PASSCODE`.
 *
 *   GET /supervisor                  the page (holds no data itself)
 *   GET /api/supervisor/session      204 when the passcode is right
 *   GET /api/supervisor/live?date=   flagged visits, critical first, the revisit
 *                                    list, the campaign days and the rules
 *   GET /api/supervisor/day?date=    every door and the map
 *
 * With no date, both answer for today in the campaign's time zone.
 *
 * Unset passcode = the whole thing answers 404, as if it did not exist. The
 * passcode travels in the `x-supervisor-passcode` header on every call, never
 * in a URL where it would land in an access log.
 */

import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import express, { type NextFunction, type Request, type Response } from 'express';

import { WEB_ROOT } from '../paths';
import { buildingsNow } from './buildings';
import { campaignFacts } from './campaign';
import { loadSupervisorConfig, localDay, type SupervisorConfig } from './config';
import { cycleDays, isDay } from './days';
import { liveView, mapView } from './report';
import { ruleList } from './rules';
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

/**
 * Constant-time for a guess of the right length. A wrong length still does
 * one comparison, so only the length can leak, never a character.
 */
export function passcodeMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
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

/** The day asked for, today with none, or null (answered 400) when it is not a date. */
function askedDay(req: Request, res: Response): string | null {
  const asked = req.query['date'] ?? '';
  if (asked === '') return today();
  if (isDay(asked)) return asked;
  res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  return null;
}

/** The day's visits, and the look-back window the doorway flag needs. */
async function visitsFor(day: string, config: SupervisorConfig) {
  const window = await evidenceOnDays(daysBefore(day, config.rules.doorway_reused.lookbackDays!));
  return { window, onDay: window.filter((e) => dayOf(e, config.timezone) === day) };
}

async function liveHandler(req: Request, res: Response): Promise<void> {
  const config = loadSupervisorConfig();
  const day = askedDay(req, res);
  if (!day) return;
  const { onDay, window } = await visitsFor(day, config);
  res.json({
    ...liveView(day, onDay, window, buildingsNow(config.map).buildings, config),
    days: cycleDays(),
    rules: ruleList(config, campaignFacts().ageBands),
  });
}

async function dayHandler(req: Request, res: Response): Promise<void> {
  const config = loadSupervisorConfig();
  const day = askedDay(req, res);
  if (!day) return;
  const { onDay, window } = await visitsFor(day, config);
  res.json(mapView(day, onDay, window, buildingsNow(config.map), config));
}

/** Mount the page and the API. Call before the static handler, so a disabled page is a 404. */
export function mountSupervisor(app: express.Express): void {
  // Read at mount: the page holds no data, and serving it from memory means
  // a request can never cost a disk read.
  const pageFile = path.join(WEB_ROOT, 'supervisor', 'index.html');
  const page = fs.existsSync(pageFile) ? fs.readFileSync(pageFile, 'utf8') : null;
  app.get(['/supervisor', '/supervisor/', '/supervisor/index.html'], (_req, res) => {
    if (!supervisorPasscode() || !page) return disabled(res);
    // Explicit, so no proxy default of no-referrer applies: the map's tile
    // server refuses requests that carry no referrer. Cross-origin requests
    // get only the origin, never the page's path.
    res
      .set('cache-control', 'no-store')
      .set('referrer-policy', 'strict-origin-when-cross-origin')
      .type('html')
      .send(page);
  });
  // The page's scripts: also hidden while the page is disabled.
  app.use('/supervisor', (_req, res, next) => (supervisorPasscode() ? next() : disabled(res)));

  const api = express.Router();
  api.use(requirePasscode);
  api.get('/session', (_req, res) => {
    res.status(204).end();
  });
  // Express 4 does not catch a rejected handler; hand the error on instead.
  api.get('/live', (req, res, next) => void liveHandler(req, res).catch(next));
  api.get('/day', (req, res, next) => void dayHandler(req, res).catch(next));
  app.use('/api/supervisor', api);
}
