import { googleSignInUrl, readGoogleReturn, RETURN_KEY, returnAddress, startGoogleSignIn } from "./googleSignIn";

/** An ID token with these claims (unsigned: only the service checks signatures). */
const token = (claims) => {
  // Base64url of the UTF-8 JSON, as Google writes it.
  const utf8 = (text) => encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
  const part = (o) => btoa(utf8(JSON.stringify(o))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
};

/** Starts a sign-in as the button does, and gives back what was sent to Google. */
const start = (from = "/my/add") => {
  const go = jest.fn();
  startGoogleSignIn({ clientId: "client-1", from, go });
  const url = new URL(go.mock.calls[0][0]);
  return { go, url, state: url.searchParams.get("state"), nonce: url.searchParams.get("nonce") };
};

describe("Google sign-in", () => {
  afterEach(() => sessionStorage.clear());

  it("asks Google's sign-in page for an ID token, with an account chooser, sent back to this site", () => {
    const url = new URL(googleSignInUrl({ clientId: "client-1", redirectUri: "https://site/sign-in", state: "s", nonce: "n" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-1",
      redirect_uri: "https://site/sign-in",
      response_type: "id_token",
      scope: "openid email profile",
      prompt: "select_account",
      state: "s",
      nonce: "n",
    });
  });

  it("sends people back to this site's sign-in page", () => {
    expect(returnAddress()).toBe(`${window.location.origin}/sign-in`);
  });

  it("goes to Google with a fresh state and nonce, and keeps them for the way back", () => {
    const { url, state, nonce } = start();
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe(returnAddress());
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(nonce).not.toBe(state);
    expect(JSON.parse(sessionStorage.getItem(RETURN_KEY))).toEqual({ state, nonce, from: "/my/add" });
    expect(start().state).not.toBe(state);
  });

  it("finds no answer in an address without one", () => {
    expect(readGoogleReturn("")).toBeNull();
    expect(readGoogleReturn("#section")).toBeNull();
  });

  it("takes the ID token that answers our own request, once", () => {
    const { state, nonce } = start();
    const idToken = token({ nonce, email: "amina@example.org", name: "Amina Ñandú" });
    expect(readGoogleReturn(`#state=${state}&id_token=${idToken}`)).toEqual({ idToken, from: "/my/add" });
    expect(sessionStorage.getItem(RETURN_KEY)).toBeNull();
    expect(readGoogleReturn(`#state=${state}&id_token=${idToken}`)).toEqual({ error: "not_ours", from: undefined });
  });

  it("refuses an answer to someone else's request", () => {
    const { state, nonce } = start();
    expect(readGoogleReturn(`#state=other&id_token=${token({ nonce })}`).error).toBe("not_ours");
    const again = start();
    expect(readGoogleReturn(`#state=${again.state}&id_token=${token({ nonce: "other" })}`).error).toBe("not_ours");
    const third = start();
    expect(readGoogleReturn(`#state=${third.state}&id_token=not-a-token`).error).toBe("not_ours");
    expect(state).toBeTruthy();
  });

  it("passes on Google's no, such as a cancelled sign-in", () => {
    start("/my");
    expect(readGoogleReturn("#error=access_denied&state=x")).toEqual({ error: "access_denied", from: "/my" });
  });
});
