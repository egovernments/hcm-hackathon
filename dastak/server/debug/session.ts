/**
 * The password gate for the HCM check page.
 *
 * One shared password, `CHECK_PASSWORD`, which is **not** an HCM login and is
 * never sent to HCM. A correct password earns an httpOnly cookie holding an
 * expiry and an HMAC of it, keyed from the password itself: nothing is stored
 * on the server, a redeploy does not log anyone out, and changing the
 * password invalidates every cookie.
 *
 * With `CHECK_PASSWORD` unset the gate is shut: nobody can log in and every
 * `/api/debug/*` route answers 404, as if it did not exist.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const SESSION_COOKIE = 'dastak_check';
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 60_000;

function configuredPassword(): string {
  return process.env.CHECK_PASSWORD ?? '';
}

function sign(expiresAt: string, password: string): string {
  return createHmac('sha256', password).update(`dastak-check:${expiresAt}`).digest('hex');
}

/**
 * Compare two strings by their UTF-8 bytes. Constant-time for equal lengths; a
 * different length still does one comparison, so only the length can leak,
 * never a character. Used for the password and for the cookie signature.
 */
export function safeEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

function cookieValue(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export function hasSession(req: Request): boolean {
  const password = configuredPassword();
  if (!password) return false;
  const [expiresAt, signature] = (cookieValue(req, SESSION_COOKIE) ?? '').split('.');
  if (!expiresAt || !signature || !(Number(expiresAt) > Date.now())) return false;
  return safeEqual(signature, sign(expiresAt, password));
}

/** Everything under `/api/debug` is invisible (404) without a session. */
export const requireSession: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (hasSession(req)) return next();
  res.status(404).json({ error: 'not found' });
};

const failures = new Map<string, number[]>();

/** Test seam. */
export function resetLoginThrottle(): void {
  failures.clear();
}

function secure(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

/** `POST /hcm-check/login` with `{password}`. 204 and a cookie, or 401. */
export function loginHandler(req: Request, res: Response): void {
  const expected = configuredPassword();
  const who = req.ip ?? 'unknown';
  const now = Date.now();
  const recent = (failures.get(who) ?? []).filter((t) => now - t < FAILURE_WINDOW_MS);

  if (!expected) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  if (recent.length >= MAX_FAILURES) {
    res.status(429).json({ error: 'too many attempts, wait a minute' });
    return;
  }

  const given = (req.body as { password?: unknown } | undefined)?.password;
  if (typeof given !== 'string' || !safeEqual(given, expected)) {
    failures.set(who, [...recent, now]);
    res.status(401).json({ error: 'wrong password' });
    return;
  }

  failures.delete(who);
  const expiresAt = String(now + SESSION_MS);
  const flags = ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_MS / 1000}`];
  if (secure(req)) flags.push('Secure');
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${expiresAt}.${sign(expiresAt, expected)}; ${flags.join('; ')}`);
  res.status(204).end();
}

export function logoutHandler(_req: Request, res: Response): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.status(204).end();
}
