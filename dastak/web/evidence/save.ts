import type { RunPayload } from './payload.js';

export const CONFIG_PATH = '/api/evidence/config';
const CONFIG_TIMEOUT_MS = 10_000;
/** A visit's photos and audio take a while over a phone connection. */
const POST_TIMEOUT_MS = 120_000;

export type SaveResult = { ok: true; folder: string } | { ok: false; error: string };

export interface SaveDeps {
  fetch: typeof fetch;
}

const browserDeps = (): SaveDeps => ({ fetch: (...args) => fetch(...args) });

/** One attempt. Never rejects. */
export async function postRun(payload: RunPayload, deps = browserDeps()): Promise<SaveResult> {
  const no = (error: string): SaveResult => ({ ok: false, error });
  let url: unknown;
  try {
    const config = await deps.fetch(CONFIG_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(CONFIG_TIMEOUT_MS),
    });
    if (!config.ok) return no(`The server answered ${config.status}.`);
    ({ url } = (await config.json()) as { url?: unknown });
  } catch {
    return no('Could not reach the server.');
  }
  if (typeof url !== 'string' || !url) return no('The server has no EVIDENCE_URL set.');

  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: 'POST',
      // Anything but a "simple" type needs a preflight, which Apps Script cannot answer.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
  } catch {
    return no('Could not reach the evidence logger.');
  }
  const reply = (await response.json().catch(() => null)) as {
    ok?: unknown;
    folder?: unknown;
    error?: unknown;
  } | null;
  if (reply?.ok === true && typeof reply.folder === 'string') {
    return { ok: true, folder: reply.folder };
  }
  if (reply?.error) return no(`The evidence logger said: ${String(reply.error)}`);
  return no(`The evidence logger did not confirm (HTTP ${response.status}).`);
}

const unsaved = new Set<RunPayload>();
let guarded = false;

/** An unsaved run lives only in this page, so ask before it is closed. */
function guardClose(): void {
  if (guarded || typeof window === 'undefined') return;
  guarded = true;
  window.addEventListener('beforeunload', (event) => {
    if (unsaved.size) event.preventDefault();
  });
}

/**
 * Posts a run and adds a line to `container`: "Saved" with the folder link, or
 * "Not saved" with a button that sends the same payload again.
 */
export async function saveRun(
  payload: RunPayload,
  container: HTMLElement,
  deps = browserDeps(),
): Promise<SaveResult> {
  const row = container.ownerDocument.createElement('p');
  container.prepend(row);
  const name = `${payload.testId || payload.kind}, ${new Date().toLocaleTimeString()}`;
  guardClose();

  const attempt = async (): Promise<SaveResult> => {
    row.replaceChildren(`${name}: Saving…`);
    unsaved.add(payload);
    const result = await postRun(payload, deps);
    if (result.ok) {
      unsaved.delete(payload);
      const link = container.ownerDocument.createElement('a');
      // The reply comes from outside; only a web address becomes a link.
      if (result.folder.startsWith('https://')) link.href = result.folder;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Open the folder';
      row.replaceChildren(`${name}: Saved. `, link);
    } else {
      const retry = container.ownerDocument.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Try saving again';
      retry.onclick = () => void attempt();
      row.replaceChildren(`${name}: Not saved. ${result.error} `, retry);
    }
    return result;
  };
  return attempt();
}
