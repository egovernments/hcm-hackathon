/**
 * The only change the harness makes to what the page sends: the test's worker
 * id, and the test prefix on every name about to be written to HCM.
 *
 * Why the prefix is added here and not spoken: "Dastak" is the wake word, so a
 * spoken "dastak e2e Suresh" would be heard as a command. The names are spoken
 * plain, the brain hears them plain (the analyse request is never touched),
 * and only the confirm and skip bodies gain the prefix on the way out.
 */

export const WORKER_ID = 'agent-e2e';
export const NAME_PREFIX = 'dastak-e2e-';

const prefixed = (name: unknown): unknown =>
  typeof name === 'string' && name.trim() && !name.startsWith(NAME_PREFIX) ? NAME_PREFIX + name.trim() : name;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

/** Puts the worker id on a capture (analyse, confirm.capture) or a skip record. */
function withWorker(record: unknown): unknown {
  return isObject(record) ? { ...record, workerId: WORKER_ID } : record;
}

function prefixResult(result: unknown): unknown {
  if (!isObject(result)) return result;
  const out: Json = { ...result };
  if (isObject(out.household)) out.household = { ...out.household, headName: prefixed(out.household.headName) };
  if (Array.isArray(out.individuals)) {
    out.individuals = out.individuals.map((p) => (isObject(p) ? { ...p, name: prefixed(p.name) } : p));
  }
  if (Array.isArray(out.delivery)) {
    out.delivery = out.delivery.map((d) =>
      isObject(d) && d.recipientName ? { ...d, recipientName: prefixed(d.recipientName) } : d,
    );
  }
  return out;
}

export type Endpoint = 'analyse' | 'confirm' | 'skip' | 'duplicate';

/** The body to send instead of `body`, for one of the page's POSTs. */
export function rewriteBody(endpoint: Endpoint, body: unknown): unknown {
  if (!isObject(body)) return body;
  switch (endpoint) {
    case 'analyse':
      return withWorker(body);
    case 'confirm':
      return { ...body, capture: withWorker(body.capture), result: prefixResult(body.result) };
    case 'skip':
      return { ...(withWorker(body) as Json), headName: prefixed(body.headName) };
    default:
      return body;
  }
}

export function endpointOf(url: string): Endpoint | null {
  const { pathname } = new URL(url);
  if (pathname === '/api/visit/analyse') return 'analyse';
  if (pathname === '/api/visit/confirm') return 'confirm';
  if (pathname === '/api/visit/skip') return 'skip';
  if (pathname === '/api/duplicate/check') return 'duplicate';
  return null;
}
