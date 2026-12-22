import type { Request, Response } from 'express';

/**
 * Health reporting.
 *
 * Contract: /api/health ALWAYS returns 200, even with no environment at all.
 * A missing or broken dependency is information to report, not a reason to
 * fail — the sandbox uses this endpoint to decide the container is alive, and
 * we want to see *which* dependency is missing rather than a dead container.
 */

export type DepStatus = 'not set' | 'unreachable' | 'ok';

export interface DepReport {
  status: DepStatus;
  /** Safe to show: never the URL itself, which carries credentials. */
  detail: string;
}

const PROBE_TIMEOUT_MS = 2500;

/** Host (and port) only — strips any user:password and path from a URL. */
function safeHost(raw: string): string {
  try {
    return new URL(raw).host || 'unparseable';
  } catch {
    return 'unparseable';
  }
}

/**
 * Reachability, not correctness. Any HTTP answer — including 401 or 404 —
 * proves something is listening, which is all this endpoint claims.
 */
export async function probeHcm(url: string | undefined): Promise<DepReport> {
  if (!url) return { status: 'not set', detail: 'HCM_URL is not set' };
  const host = safeHost(url);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return { status: 'ok', detail: `${host} responded ${res.status}` };
  } catch (err) {
    return { status: 'unreachable', detail: `${host}: ${describe(err)}` };
  }
}

/** Opens a connection and runs `select 1`. Read-only, so safe to call often. */
export async function probeDatabase(url: string | undefined): Promise<DepReport> {
  if (!url) return { status: 'not set', detail: 'DATABASE_URL is not set' };
  const host = safeHost(url);

  let Client: typeof import('pg').Client;
  try {
    ({ Client } = await import('pg'));
  } catch (err) {
    return { status: 'unreachable', detail: `pg driver unavailable: ${describe(err)}` };
  }

  const client = new Client({ connectionString: url, connectionTimeoutMillis: PROBE_TIMEOUT_MS });
  try {
    await client.connect();
    await client.query('select 1');
    return { status: 'ok', detail: `${host} answered select 1` };
  } catch (err) {
    return { status: 'unreachable', detail: `${host}: ${describe(err)}` };
  } finally {
    // The probe must not leak a connection even when the query threw.
    await client.end().catch(() => undefined);
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    // TimeoutError is what AbortSignal.timeout raises; say so plainly.
    return err.name === 'TimeoutError' ? `timed out after ${PROBE_TIMEOUT_MS}ms` : err.message;
  }
  return String(err);
}

export async function healthHandler(_req: Request, res: Response): Promise<void> {
  try {
    const [hcm, database] = await Promise.all([
      probeHcm(process.env.HCM_URL),
      probeDatabase(process.env.DATABASE_URL),
    ]);

    res.status(200).json({
      service: 'dastak',
      status: 'ok',
      team: process.env.TEAM ?? null,
      tenant: process.env.TENANT ?? 'kb',
      time: new Date().toISOString(),
      dependencies: { hcm, database },
    });
  } catch (err) {
    // Belt and braces: the probes already swallow their own failures, so
    // reaching here means a bug in this handler. Still answer 200 — a crashing
    // health check is worse than a degraded one.
    res.status(200).json({
      service: 'dastak',
      status: 'degraded',
      time: new Date().toISOString(),
      error: describe(err),
    });
  }
}
