// A fake engine for the tests: fetch is replaced by a router of "METHOD /path" handlers. An unhandled call fails the test.
import { vi } from "vitest";

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}
export type Handler = (call: { body: unknown; headers: Record<string, string> }) => Reply | Promise<Reply>;
export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

export function fakeApi(routes: Record<string, Handler | Reply>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^\/api/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url, body, headers });
    const handler = routes[`${method} ${url}`];
    if (!handler) throw new Error(`Unexpected call: ${method} ${url}`);
    const reply = typeof handler === "function" ? await handler({ body, headers }) : handler;
    const text = reply.body === undefined ? "" : JSON.stringify(reply.body);
    return new Response(text, { status: reply.status ?? 200, headers: reply.headers });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn, count: (key: string) => calls.filter((c) => `${c.method} ${c.path}` === key).length };
}
