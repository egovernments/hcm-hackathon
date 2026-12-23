// Talks to the service. The sign-in, when there is one, lives in this module's memory only:
// it is never put in the address, in storage or in a log, and reloading the page forgets it.

let signIn = null;

export function setSignIn(requestInfo) {
  signIn = requestInfo;
}

export function signedIn() {
  return signIn !== null;
}

export function signOut() {
  signIn = null;
}

// Sign in through the service, which forwards to HCM. The password is used for this one
// request and kept nowhere; the token stays in this module's memory until the page reloads.
export async function signInWith(username, password, tenantId) {
  let response;
  try {
    response = await fetch("/signin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password, tenantId }),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new Problem(0, null);
  }
  let answer = null;
  try {
    answer = await response.json();
  } catch {
    answer = null;
  }
  if (!response.ok || !answer || !answer.token) {
    throw new Problem(response.status, answer && answer.error ? answer.error.code : null);
  }
  signIn = { apiId: "boundary-crosswalk", authToken: answer.token };
  return answer.user;
}

export class Problem extends Error {
  constructor(status, code) {
    super("request failed");
    this.status = status;
    this.code = code;
  }
}

export async function call(path, body) {
  const payload = signIn ? { RequestInfo: signIn, ...body } : body;
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
  } catch {
    throw new Problem(0, null);
  }
  let answer = null;
  try {
    answer = await response.json();
  } catch {
    answer = null;
  }
  if (!response.ok) {
    throw new Problem(response.status, answer && answer.error ? answer.error.code : null);
  }
  return answer;
}
