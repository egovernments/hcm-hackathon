import type { Request, Response } from 'express';

import { currentTenantId } from '../config';
import { visitStoreError } from './db/visits';
import { getHcmClient, hcmClientReason, hcmHost, HcmError } from './hcm';

/**
 * Health reporting.
 *
 * Contract: /api/health ALWAYS returns 200, even with no environment at all.
 * A missing or broken dependency is information to report, not a reason to
 * fail — the sandbox uses this endpoint to decide the container is alive, and
 * we want to see *which* dependency is missing rather than a dead container.
 *
 * The endpoint is public, so it answers with statuses only: no hosts, user
 * names, addresses, paths or error text. A probe's `detail` stays in-process.
 */

export type DepStatus = 'not set' | 'unreachable' | 'ok';

export interface DepReport {
  status: DepStatus;
  /** For `test:hcm`, never for the response. Still never carries a credential. */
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
 * How to reach the hackathon Postgres: encrypted, certificate not verified.
 *
 * The sandbox serves a self-signed certificate and the Credentials page says
 * SSL mode `require`. Passing `ssl: { rejectUnauthorized: false }` is not
 * enough on its own: `pg` lets whatever it parses from the connection string
 * override that option, and it reads `sslmode=require` as "verify the
 * certificate". So the `ssl*` parameters are removed from the URL first.
 *
 * `sslmode=disable` is the one value kept: it asks for no TLS at all.
 */
export function pgConfigFor(url: string): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: false };
} {
  try {
    const parsed = new URL(url);
    const disabled = parsed.searchParams.get('sslmode') === 'disable';
    const sslKeys = [...parsed.searchParams.keys()].filter(
      (key) => key.startsWith('ssl') || key === 'uselibpqcompat',
    );
    for (const key of sslKeys) parsed.searchParams.delete(key);
    return {
      connectionString: sslKeys.length ? parsed.toString() : url,
      ssl: disabled ? false : { rejectUnauthorized: false },
    };
  } catch {
    // An unparseable URL is pg's problem to report, not ours to guess at.
    return { connectionString: url, ssl: { rejectUnauthorized: false } };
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

  const config = pgConfigFor(url);
  const client = new Client({ ...config, connectionTimeoutMillis: PROBE_TIMEOUT_MS });
  try {
    await client.connect();
    await client.query('select 1');
    return {
      status: 'ok',
      detail:
        `${host} answered select 1` +
        (config.ssl === false ? ' (no TLS)' : ' (TLS, certificate not verified)'),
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
 * Reported alongside HCM and Postgres because if it is unreachable, visits
 * still reach HCM and the part only Dastak holds is silently gone.
 */
export function probeVisitStore(): DepStatus {
  return visitStoreError() ? 'unreachable' : 'ok';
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
      tenant: currentTenantId(),
      time: new Date().toISOString(),
      dependencies: {
        hcm: { status: hcm.status },
        database: { status: database.status },
        dastakRecord: { status: probeVisitStore() },
      },
    });
  } catch {
    // Belt and braces: the probes already swallow their own failures, so
    // reaching here means a bug in this handler. Still answer 200 — a crashing
    // health check is worse than a degraded one.
    res.status(200).json({
      service: 'dastak',
      status: 'degraded',
      time: new Date().toISOString(),
    });
  }
}
