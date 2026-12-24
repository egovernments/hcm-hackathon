/* What the assistant sends and takes: docs/CHAT-API.md, contract 1. The only file that knows its addresses. */
import { credentials } from "../access.ts";
import type { Filled } from "../openReport";
import type { Data, Refusal, Section, Spec } from "../types";

export type Check = { result: "agrees" | "corrected" | "unchecked" | "withheld" | "plain" | string; figures?: { answer?: string; label?: string; shown?: string; place?: string }[]; why?: string; was?: string; /** Unchecked, but only for its wording. */ figuresRight?: boolean };
export type How = { plain?: string; area?: string; campaign?: string; period?: string; dates?: { from?: string; to?: string } | string | null; records?: number; notes?: string[] };
export type Change = { op: string; part?: string; text: string; check?: Check };
export type Proposal = { id: string; kind: "new" | "change"; title: string; changes: Change[]; spec: Spec; base?: string; /** An earlier suggestion this one takes the place of. */ replaces?: string; /** Which button goes in place of Accept. */ apply?: "accept" | "editor" | "copy" | string; left?: string[]; expires?: string };
export type Confirm = { id: string; action: string; title: string; lines: string[]; button: string; sends?: boolean; expires?: string };
type E<T extends string, F> = { type: T; n: number } & F;
export type Event = E<"start", { conversation: string; turn: string; /** The assistant began a new conversation, because this one was about another report. */ fresh?: string }> | E<"working", { text: string }> | E<"text", { id: string; text: string; check?: Check }>
  | E<"answer", { id: string; section: Section; data: Data | Refusal; how?: How }> | E<"proposal", Proposal> | E<"confirm", Confirm>
  | E<"choices", { text: string; options: string[] }> | E<"error", { code: string; message: string; retry?: boolean }> | E<"done", { why?: string; left?: { questions?: number } }>;
export type Status = { on: boolean; /** Always on the panel while it is there: "Anonymised data. Totals only, not for sharing". */ notice?: string; code?: string; message?: string; standIn?: boolean; simulated?: boolean; me?: { role: string; label: string; area?: string; campaigns?: string[] }; left?: { questions?: number }; starters?: string[] };
export type Context = { screen: "home" | "catalogue" | "report" | "reports"; report?: { id?: string; version?: number; spec: Spec }; part?: string; campaign?: string; language: string; surface?: "editor" | "reader"; can_edit?: boolean; /** Who gets it, when and as what, where that is set too. */ setup?: unknown };
export type Turn = { turn: string; message: string; events: Event[] };

export class ChatError extends Error { constructor(message: string, public code: string, public retry: boolean) { super(message); } }
async function send(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  // The assistant takes only JSON, even for a plain "stop".
  if (method === "POST" && body === undefined) body = {}; let r: Response;
  try { r = await fetch("/chat/" + path, { method, signal, headers: { ...credentials(), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new ChatError("", "OFFLINE", true); }
  if (r.ok) return r;
  const j = await r.json().catch(() => ({})), x = typeof j.error === "object" ? j.error : { message: j.error };
  throw new ChatError(x?.message ?? "", x?.code ?? "FAILED", x?.retry ?? r.status >= 500);
}
const call = async <T,>(path: string, method = "POST", body?: unknown) => (await send(path, method, body)).json() as Promise<T>;

export const getStatus = () => call<Status>("status", "GET");
export const getTalk = (id: string) => call<{ conversation: string; turns: Turn[] }>(`conversations/${id}`, "GET");
export const stopTalk = (id: string) => call(`conversations/${id}/stop`).catch(() => {});
export const forget = (id: string) => call(`conversations/${id}`, "DELETE").catch(() => {});
export const accept = (id: string, spec?: Spec, copy?: boolean) => call<{ spec: Spec; setup?: Filled }>(`proposals/${id}/accept`, "POST", { ...(spec ? { spec } : {}), ...(copy ? { as: "copy" } : {}) });
export const dismiss = (id: string) => call(`proposals/${id}/dismiss`).catch(() => {});
export const cancel = (id: string) => call(`actions/${id}/cancel`).catch(() => {});

export type Done = { text?: string; report?: { id: string; version?: number }; simulated?: boolean; schedule?: { plain?: string }; proposal?: Proposal; again?: boolean; file?: { name: string; blob: Blob } };
export async function confirm(id: string): Promise<Done> {
  const r = await send(`actions/${id}/confirm`, "POST"), cd = r.headers.get("content-disposition");
  if (!cd && /json/.test(r.headers.get("content-type") ?? "")) return r.json();
  return { file: { name: /filename="?([^";]+)/.exec(cd ?? "")?.[1] ?? "report", blob: await r.blob() } };
}
/** Sends a message and hands over each event as it arrives. Throws CUT when the stream ends with no `done`. */
export async function ask(body: { conversation?: string; message: string; context: Context }, signal: AbortSignal, on: (e: Event) => void) {
  const r = await send("chat", "POST", body, signal), rd = r.body!.getReader(), dec = new TextDecoder(); let buf = "", ended = false;
  const line = (l: string) => { if (!l.trim()) return; let e: Event; try { e = JSON.parse(l); } catch { return; } on(e); if (e.type === "done") ended = true; };
  try { for (;;) { const { done, value } = await rd.read(); buf += dec.decode(value, { stream: !done }); const l = buf.split("\n"); buf = l.pop()!; l.forEach(line); if (done) break; } line(buf); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; }
  if (!ended) throw new ChatError("", "CUT", true);
}
