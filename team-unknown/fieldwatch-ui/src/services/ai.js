// The dashboard's AI helper (server/ai), which only `npm run dev` serves.
// It checks the comments on a flag step before they are saved, and suggests
// dismiss reasons. A built site has no helper, so aiStatus() says "off" and
// both are skipped there.
// These calls go to the dev server only, never to the engine, and carry no
// engine sign-in token.

export class AiError extends Error {
  constructor(status, body) {
    super(body?.message || `The AI request failed (${status}).`);
    this.name = "AiError";
    this.status = status;
    this.code = body?.code || null;
  }
}

/** { enabled, model } from the dev server; { enabled: false } anywhere else. */
export async function aiStatus() {
  if (!import.meta.env.DEV) return { enabled: false };
  try {
    const res = await fetch("/ai/status", { headers: { Accept: "application/json" } });
    if (!res.ok) return { enabled: false };
    return await res.json();
  } catch {
    return { enabled: false };
  }
}

/** For useQuery and ensureQueryData: asked once per page load. */
export const aiStatusQuery = { queryKey: ["ai-status"], queryFn: aiStatus, staleTime: Infinity, retry: false };

/** POST /ai/{feature}. Resolves to the answer; rejects with AiError. */
export async function askAi(feature, body) {
  let res;
  try {
    res = await fetch(`/ai/${feature}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-FieldWatch-AI": "1" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AiError(0, { code: "NETWORK", message: "Cannot reach the dev server's AI helper." });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new AiError(res.status, data);
  return data;
}
