// The dashboard's AI helper (server/ai), which `npm run dev` serves.
// It checks the comments on a flag step before they are saved, and suggests
// dismiss reasons. A built site has no helper, so aiStatus() says "off" and
// both are skipped there, unless it is built with VITE_AI_HELPER=on for a
// server that has a shared one.
// These calls go to the page's own server, never to the engine. Only a shared
// helper gets the engine sign-in token, to ask the engine who is calling.

import { signInHeader } from "./http.js";

const SHARED = import.meta.env.VITE_AI_HELPER === "on";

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
  if (!import.meta.env.DEV && !SHARED) return { enabled: false };
  try {
    const res = await fetch("/ai/status", { headers: { Accept: "application/json" } });
    if (!res.ok) return { enabled: false };
    return await res.json();
  } catch {
    return { enabled: false };
  }
}

/** Whether the helper answers "comment" or "dismiss", by its status. */
export const aiAnswers = (status, feature) => status?.enabled === true && (!status.features || status.features.includes(feature));

/** For useQuery and ensureQueryData: asked once per page load. */
export const aiStatusQuery = { queryKey: ["ai-status"], queryFn: aiStatus, staleTime: Infinity, retry: false };

/** POST /ai/{feature}. Resolves to the answer; rejects with AiError. */
export async function askAi(feature, body) {
  let res;
  try {
    res = await fetch(`/ai/${feature}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-FieldWatch-AI": "1", ...(SHARED ? signInHeader() : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AiError(0, { code: "NETWORK", message: "Cannot reach the AI helper." });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new AiError(res.status, data);
  return data;
}
