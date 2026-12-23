/**
 * Google sign-in by OpenID Connect, started from our own DIGIT Button. The person goes to Google's sign-in page,
 * chooses an account, and Google sends them back to this site's sign-in address with an ID token in the address's
 * #fragment (response_type=id_token). The calendar service checks that token, as before.
 *
 * Google's own button is not used: Google ignores clicks on it while it is hidden, and the page shows a DIGIT Button.
 *
 * Google only sends people back to addresses listed as "Authorized redirect URIs" on the OAuth client, so each
 * site's sign-in address must be listed there, e.g. http://localhost:3000/calendar/sign-in and
 * https://<host>/shared-calendar/sign-in (see returnAddress).
 */
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
// sessionStorage, while the person is at Google: { state, nonce, from }. Removed when they come back.
export const RETURN_KEY = "shcc-google-sign-in";

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Where Google sends people back to: this site's sign-in page. */
export const returnAddress = () => `${window.location.origin}${BASENAME}${ROUTES.SIGN_IN}`;

/** Google's sign-in page, asking for an ID token for `clientId`, with an account chooser. */
export const googleSignInUrl = ({ clientId, redirectUri, state, nonce }) =>
  `${AUTH_URL}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "id_token",
    scope: "openid email profile",
    prompt: "select_account",
    state,
    nonce,
  })}`;

/** Sends the browser to Google's sign-in page. `from` is the page to open after signing in. */
export const startGoogleSignIn = ({ clientId, from, go = (url) => window.location.assign(url) }) => {
  const state = random();
  const nonce = random();
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify({ state, nonce, from }));
  } catch {
    // Storage blocked: the answer cannot be matched to this request, so it will be refused on the way back.
  }
  go(googleSignInUrl({ clientId, redirectUri: returnAddress(), state, nonce }));
};

/** The claims inside an ID token, read without checking it: only to compare the nonce. The service checks the token. */
const claims = (jwt) => {
  try {
    const part = String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    // Base64 to UTF-8 text, through percent-encoding.
    return JSON.parse(decodeURIComponent(Array.from(atob(part), (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join("")));
  } catch {
    return null;
  }
};

/**
 * Google's answer, from the address's #fragment. Null when there is none. Otherwise { idToken, from } when it
 * answers our own request (the same state, and the token carries our nonce), or { error, from } when Google said
 * no ("access_denied" when the person cancelled) or the answer is not ours ("not_ours"). The kept request is
 * removed either way, so an answer is used once.
 */
export const readGoogleReturn = (hash) => {
  const answer = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  if (!answer.has("id_token") && !answer.has("error")) return null;
  let sent = null;
  try {
    sent = JSON.parse(sessionStorage.getItem(RETURN_KEY));
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    sent = null;
  }
  const from = sent?.from;
  if (answer.has("error")) return { error: answer.get("error"), from };
  const idToken = answer.get("id_token");
  if (!sent?.state || answer.get("state") !== sent.state || claims(idToken)?.nonce !== sent.nonce) return { error: "not_ours", from };
  return { idToken, from };
};
