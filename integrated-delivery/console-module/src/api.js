/* Calls to the integrated-delivery API, which the console copy's nginx forwards under /idel/ on this same address. */
const BASE = "/idel";

let sendToken = false;
let inFlight = 0;

/* The console token is sent only when the API says it accepts console sign-ins and needs one. */
export const acceptConsoleSignIn = (on) => { sendToken = !!on; };
export const callsInFlight = () => inFlight;

export async function health() {
  const res = await fetch(`${BASE}/health`);
  if (!res.ok) throw new Error("The service is not answering.");
  return res.json();
}

export async function api(path, { method = "GET", body, programme, wait = 20000 } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (programme) headers["X-Programme-Id"] = programme;
  const token = sendToken ? window.Digit?.UserService?.getUser?.()?.access_token : null;
  if (token) headers["X-Console-Token"] = token;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), wait);
  inFlight++;
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: stop.signal });
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "The service took too long to answer. Try again in a moment."
      : "Cannot reach the service. Check the connection and try again.");
  } finally {
    clearTimeout(timer);
    inFlight--;
  }
  if (res.status === 401) {
    const err = new Error(sendToken
      ? "The service did not accept your console session. Sign in to the console again."
      : "This service needs an access key and does not accept console sign-ins. Use its own pages instead.");
    err.signIn = sendToken;
    throw err;
  }
  if (!res.ok) {
    let detail = res.status >= 502 && res.status <= 504 ? "Cannot reach the service. Try again in a moment." : "The request was not accepted.";
    try { const j = await res.json(); if (typeof j.detail === "string") detail = j.detail; } catch (e) { /* keep the default */ }
    throw new Error(detail);
  }
  return res.json();
}
