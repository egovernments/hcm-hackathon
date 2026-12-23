/**
 * What the server log may say about a failure: step, status and code. An error's
 * message can quote HCM's response body, so it is never included.
 */

import { HcmError } from './hcm';

export function errorLogDetail(step: string, err: unknown): string {
  if (err instanceof HcmError) {
    // With no status there is no HCM code either; a timeout is worth telling apart.
    const code = err.code ?? (err.message.includes('timed out') ? 'TIMEOUT' : 'none');
    return `step=${err.step} status=${err.httpStatus ?? 'none'} code=${code}`;
  }
  const e = (err ?? {}) as { status?: unknown; code?: unknown };
  const code = e.code ?? (err as object | undefined)?.constructor?.name ?? 'unknown';
  return `step=${step} status=${String(e.status ?? 'none')} code=${String(code)}`;
}
