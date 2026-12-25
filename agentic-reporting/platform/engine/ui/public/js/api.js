// Every request to the server. An error always carries a sentence a person can read.
export class ApiError extends Error {
  constructor(status, code, text, body) { super(text); this.status = status; this.code = code; this.body = body; }
}
const WORDS = {
  0: "The engine can't be reached. Check the connection and try again.",
  401: "You are not signed in any more. Choose who you are again.",
  403: "This is not for your role or area.",
  404: "This doesn't exist, or it is outside your area.",
  409: "This changed in the meantime.",
  413: "The text is too long.",
  429: "Too many messages in a short time. Wait a minute and try again.",
  503: "The engine can't save anything at the moment. Nothing was received.",
};
/** With real accounts a 401 means that the sign-in has run out. The frame says so on every page, wherever it was noticed. */
let ended = null;
export const whenEnded = (work) => { ended = work; };
export async function call(path, body, { fetcher = fetch, wait = 15000 } = {}) {
  const stop = AbortSignal.timeout(wait);
  let res, data = null;
  try {
    res = await fetcher(path, body === undefined
      ? { signal: stop, credentials: "same-origin", cache: "no-store" }
      : { method: "POST", signal: stop, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    data = await res.json();
  } catch (e) {
    if (!res) throw new ApiError(0, "offline", WORDS[0]);
    if (res.ok) throw new ApiError(0, "unreadable", "The engine gave an answer this page can't read. Try again.");
  }
  if (res.status === 401 && ended) { ended(); throw new ApiError(401, "sign_in", "Your sign-in has ended. Sign in again, then repeat this.", data); }
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.text ?? WORDS[res.status] ?? "Something went wrong in the engine. Try again.", data);
  return data;
}
export const get = (path) => call(path);
export const post = (path, body) => call(path, body);
