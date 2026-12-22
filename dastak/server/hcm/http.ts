/**
 * The HTTP layer for `live.ts`.
 *
 * Everything that talks to `HCM_URL` goes through here, for one reason above
 * all the others: **nothing in this file ever puts a request body in an error
 * message or a log line.** Every HCM POST body carries `RequestInfo.authToken`,
 * and the login body carries the password. An exception message that quoted
 * the request would leak both into a stack trace.
 *
 * What a failure is allowed to say: the path, the status, HCM's own error code
 * and HCM's own message.
 */

import { HcmError } from './client';

/**
 * Long enough for a cold Kafka-backed create.
 *
 * The sandbox's household and project services routinely take 20–30 s on a
 * first write, and a write that we abandoned still lands — the smoke test
 * confirmed a household member that "timed out" at 20 s was in the database.
 * Giving up early therefore does not prevent the write, it only loses the id.
 */
const DEFAULT_TIMEOUT_MS = 60000;

/** `HCM_URL` with any trailing slash removed. Throws if it is not configured. */
export function hcmBaseUrl(): string {
  const raw = process.env.HCM_URL;
  if (!raw) throw new HcmError('HCM_URL is not set', 'config');
  return raw.replace(/\/+$/, '');
}

/** Host and port only. Safe to log; the full URL is not. */
export function hcmHost(): string {
  try {
    return new URL(hcmBaseUrl()).host;
  } catch {
    return 'unparseable';
  }
}

/**
 * HCM's error envelope: `{ ResponseInfo, Errors: [{ code, message, … }] }`.
 * Validation failures and gateway rejections both use it, with different
 * codes — `TENANT_ID_INVALID`, `DUPLICATE_ENTITY`, `CustomException`.
 */
interface HcmErrorBody {
  Errors?: Array<{ code?: string; message?: string; description?: string }>;
}

/**
 * How much of HCM's own message we are willing to repeat.
 *
 * This is not cosmetic. On a `VALIDATION_ERROR` the project service echoes
 * **the entire request back inside `Errors[0].message`** — including
 * `RequestInfo.authToken` and the logged-in user's `mobileNumber`. Passing
 * that through to an exception message would put a live auth token and
 * somebody's phone number into every log line and stack trace that touched it.
 */
const MAX_HCM_MESSAGE = 240;

/** Fragments that mean the message has a request body embedded in it. */
const ECHOED_REQUEST = ['authToken', 'requestBody', 'mobileNumber', 'RequestInfo'];

/**
 * HCM's message, made safe to log, plus the real error code hiding inside it.
 *
 * The outer `Errors[0].code` on an echoed message is always the generic
 * `VALIDATION_ERROR`; the code that says what actually went wrong —
 * `DUPLICATE_ENTITY`, `NON_EXISTENT_RELATED_ENTITY`, `TASK_NOT_ALLOWED` — is
 * inside the echoed text as `errorCode=…`. Callers branch on that, so it is
 * lifted out before the rest is discarded.
 *
 * Discarded, not truncated: a truncated echo would still begin with the token.
 */
function safeMessage(raw: string | undefined): { message?: string; code?: string } {
  if (!raw) return {};

  if (ECHOED_REQUEST.some((needle) => raw.includes(needle))) {
    const code = /errorCode=([A-Z_]+)/.exec(raw)?.[1];
    const detail = /errorMessage=([^,)]+)/.exec(raw)?.[1]?.trim();
    const lifted = [code, detail].filter(Boolean).join(': ');
    return {
      ...(code ? { code } : {}),
      message: lifted
        ? `${lifted} (HCM echoed the request back; the rest is withheld)`
        : 'HCM echoed the request back in its error message; withheld',
    };
  }

  return { message: raw.length > MAX_HCM_MESSAGE ? `${raw.slice(0, MAX_HCM_MESSAGE)}…` : raw };
}

/** The first error HCM reported, flattened into `code` and a safe `message`. */
function firstError(body: unknown): { code?: string; message?: string } {
  const errors = (body as HcmErrorBody | null)?.Errors;
  const first = Array.isArray(errors) ? errors[0] : undefined;
  if (!first) return {};

  const safe = safeMessage(first.message ?? first.description);
  // The inner code wins: the outer one is `VALIDATION_ERROR` for everything.
  const code = safe.code ?? first.code;
  return {
    ...(code ? { code } : {}),
    ...(safe.message ? { message: safe.message } : {}),
  };
}

export interface HcmRequestOptions {
  /** Query parameters. `tenantId`, `limit` and `offset` are `@NotNull` on
   *  every search and every bulk write, so most calls pass all three. */
  params?: Record<string, string | number | boolean>;
  timeoutMs?: number;
}

/**
 * POST JSON to HCM and return the parsed body.
 *
 * `step` names what was being attempted, so a failure reads as
 * "create household: DUPLICATE_ENTITY" rather than a bare status code.
 *
 * Note that HCM answers **202, not 200**, on the non-bulk create endpoints —
 * and the persisted entity, with its server id, is in that 202 body. It is not
 * "accepted, result unknown", so 2xx is accepted here as success.
 */
export async function hcmPost<T>(
  path: string,
  body: unknown,
  step: string,
  options: HcmRequestOptions = {},
): Promise<T> {
  const url = new URL(hcmBaseUrl() + path);
  for (const [key, value] of Object.entries(options.params ?? {})) {
    url.searchParams.set(key, String(value));
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const why = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : describe(err);
    throw new HcmError(`${step}: ${hcmHost()} ${why}`, step);
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // The gateway serves an nginx HTML 404 for paths it does not route, which
    // is worth distinguishing from a service-level rejection.
    throw new HcmError(
      `${step}: HTTP ${res.status}, non-JSON response (${text.length} bytes)`,
      step,
      res.status,
    );
  }

  if (!res.ok) {
    const { code, message } = firstError(parsed);
    throw new HcmError(
      `${step}: HTTP ${res.status}${code ? ` ${code}` : ''}${message ? ` — ${message}` : ''}`,
      step,
      res.status,
      code,
    );
  }

  return parsed as T;
}

/**
 * `POST /user/oauth/token` — form-encoded, not JSON, and the only call that
 * carries the password.
 *
 * Isolated here so the password never passes through `hcmPost`, and so a
 * failure can say what a worker needs to hear ("HCM rejected the login")
 * rather than a bare 401.
 */
export async function hcmFormPost<T>(
  path: string,
  form: Record<string, string>,
  step: string,
  headers: Record<string, string> = {},
): Promise<T> {
  const body = new URLSearchParams(form);

  let res: Response;
  try {
    res = await fetch(hcmBaseUrl() + path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: body.toString(),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const why = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : describe(err);
    throw new HcmError(`${step}: ${hcmHost()} ${why}`, step);
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HcmError(`${step}: HTTP ${res.status}, non-JSON response`, step, res.status);
  }

  if (!res.ok) {
    // The token endpoint uses OAuth's own error shape, not HCM's `Errors[]`.
    const oauth = parsed as { error_description?: string; error?: string } | null;
    const detail = oauth?.error_description ?? oauth?.error ?? firstError(parsed).message;
    throw new HcmError(
      `${step}: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`,
      step,
      res.status,
    );
  }

  return parsed as T;
}

export function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
