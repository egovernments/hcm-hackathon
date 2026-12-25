import { credentials } from "./access.ts";
/** fetch that says who is asking, on every request to this app. And a dropped connection or a service that is restarting is tried twice more. Only for requests that change nothing. */
export async function ask(url: string, given?: RequestInit): Promise<Response> {
  const init = { ...given, headers: { ...credentials(), ...given?.headers as Record<string, string> | undefined } };
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, init); if (i >= 2 || r.status !== 503) return r; } catch (e) { if (i >= 2 || init?.signal?.aborted) throw e; }
    await new Promise((ok) => setTimeout(ok, 400 * 3 ** i));
  }
}
