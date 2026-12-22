import type { Request, Response } from 'express';

import { countVisits, visitStoreError, visitStorePath } from './db/visits';
import { getHcmClient, hcmClientReason, hcmHost, HcmError } from './hcm';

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
 * HCM is `ok` only when a user token was actually obtained.
 *
 * Reachability is not the claim being made here. The gateway answers 200 to
 * anything, including a login with the wrong password, so "something is
 * listening" tells a judge nothing about whether Dastak can write a household.
 * A token proves the URL, the credentials and the tenant are all right
 * together, and that is the only thing worth reporting.
 *
 * It stays cheap to call: the client caches its token for the full 7-day
 * lifetime, so only the first health check after a restart logs in.
 */
export async function probeHcm(url: string | undefined): Promise<DepReport> {
  if (!url) return { status: 'not set', detail: 'HCM_URL is not set' };

  const reason = hcmClientReason();
  if (reason !== 'live') {
    // Credentials absent, or the fixture forced. Say which, never what.
    return { status: 'not set', detail: reason };
  }

  const host = hcmHost();
  try {
    const token = await Promise.race([
      getHcmClient().getToken(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`timed out after ${PROBE_TIMEOUT_MS}ms`)),
          PROBE_TIMEOUT_MS,
        ),
      ),
    ]);
    const tenant = token.userInfo.tenantId;
    const roles = token.userInfo.roles.length;
    // The uuid and the roles, never the token itself.
    return {
      status: 'ok',
      detail: `${host}: token for ${token.userInfo.userName ?? 'user'} on tenant ${tenant}, ${roles} roles`,
    };
  } catch (err) {
    const why = err instanceof HcmError ? err.message : describe(err);
    return { status: 'unreachable', detail: `${host}: ${why}` };
  }
}

/**
 * TLS for the hackathon Postgres.
 *
 * The sandbox's database serves a **self-signed certificate**, and the
 * organisers' Credentials page says to connect with SSL mode `require` — not
 * `verify-full`. `node-postgres` defaults to verifying, so until this existed
 * `/api/health` reported the database as
 * `unreachable: self-signed certificate in certificate chain` on the sandbox
 * while `psql` on the same box connected fine. The connection was never the
 * problem; the verification was.
 *
 * `rejectUnauthorized: false` is the exact meaning of `sslmode=require`: the
 * traffic is encrypted, the certificate is not checked against a CA. It is a
 * weaker guarantee than `verify-full` and it is the one the server offers.
 * This is read-only, synthetic, anonymised campaign data on a hackathon
 * network, so that trade is the organisers' to make and they made it.
 *
 * A URL that asks for something stronger wins: if `DATABASE_URL` carries its
 * own `sslmode`, it is honoured rather than quietly downgraded.
 */
export function sslOptionFor(url: string): false | { rejectUnauthorized: boolean } {
  let mode: string | null = null;
  try {
    mode = new URL(url).searchParams.get('sslmode');
  } catch {
    // An unparseable URL is pg's problem to report, not ours to guess at.
  }

  if (mode === 'disable') return false;
  if (mode === 'verify-ca' || mode === 'verify-full') return { rejectUnauthorized: true };
  // `require`, `prefer`, `allow`, or nothing at all: encrypt, do not verify.
  return { rejectUnauthorized: false };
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

  const client = new Client({
    connectionString: url,
    ssl: sslOptionFor(url),
    connectionTimeoutMillis: PROBE_TIMEOUT_MS,
  });
  try {
    await client.connect();
    await client.query('select 1');
    const ssl = sslOptionFor(url);
    return {
      status: 'ok',
      detail:
        `${host} answered select 1` +
        (ssl === false
          ? ' (no TLS)'
          : ssl.rejectUnauthorized
            ? ' (TLS, certificate verified)'
            : ' (TLS, certificate not verified — sslmode=require)'),
    };
  } catch (err) {
    return { status: 'unreachable', detail: `${host}: ${describe(err)}` };
  } finally {
    // The probe must not leak a connection even when the query threw.
    await client.end().catch(() => undefined);
  }
}

/**
 * Dastak's own record — the refusal reasons, recipient names, skip reasons and
 * SOP checks HCM has no field for.
 *
 * Reported alongside HCM and Postgres because it is a dependency in exactly
 * the same sense: if it is unreachable, visits still reach HCM and the
 * campaign still counts them, and the part only Dastak holds is silently
 * gone. `path` is included so a redeploy that moved it is visible, and the
 * status is `ok` even with zero rows — an empty store is a fresh container,
 * not a broken one.
 */
export function probeVisitStore(): DepReport & { visits: number; path: string } {
  const error = visitStoreError();
  const path = visitStorePath();
  if (error) return { status: 'unreachable', detail: error, visits: 0, path };
  const visits = countVisits();
  return {
    status: 'ok',
    detail: `${visits} visit${visits === 1 ? '' : 's'} held locally; lost on redeploy`,
    visits,
    path,
  };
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
      dependencies: { hcm, database, dastakRecord: probeVisitStore() },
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
