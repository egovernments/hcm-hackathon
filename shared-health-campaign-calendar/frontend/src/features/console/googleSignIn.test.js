import { loadGoogleScript, renderGoogleButton, resetGoogleScript } from "./googleSignIn";

const fakeGoogle = () => ({ accounts: { id: { initialize: jest.fn(), renderButton: jest.fn() } } });

describe("Google sign-in script", () => {
  afterEach(() => {
    delete window.google;
    resetGoogleScript();
    document.head.querySelectorAll("script").forEach((s) => s.remove());
  });

  it("uses Google's script when it is already on the page", async () => {
    window.google = fakeGoogle();
    await expect(loadGoogleScript()).resolves.toBe(window.google);
    expect(document.head.querySelector("script")).toBeNull();
  });

  it("adds Google's script once, and resolves when it loads", async () => {
    const first = loadGoogleScript();
    const second = loadGoogleScript();
    const scripts = document.head.querySelectorAll("script");
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe("https://accounts.google.com/gsi/client");
    window.google = fakeGoogle();
    scripts[0].onload();
    await expect(first).resolves.toBe(window.google);
    expect(second).toBe(first);
  });

  it("fails when the script loads without Google's sign-in", async () => {
    const loading = loadGoogleScript();
    document.head.querySelector("script").onload();
    await expect(loading).rejects.toThrow("did not load");
  });

  it("fails when the script cannot load, and tries again next time", async () => {
    const loading = loadGoogleScript();
    document.head.querySelector("script").onerror();
    await expect(loading).rejects.toThrow("did not load");
    loadGoogleScript();
    expect(document.head.querySelectorAll("script")).toHaveLength(2);
  });

  it("draws the button and passes on the ID token", async () => {
    window.google = fakeGoogle();
    const onIdToken = jest.fn();
    const element = document.createElement("div");
    await renderGoogleButton(element, "client-1", onIdToken);
    const { initialize, renderButton } = window.google.accounts.id;
    expect(renderButton).toHaveBeenCalledWith(element, expect.objectContaining({ text: "continue_with", width: 382 }));
    const { client_id: clientId, callback } = initialize.mock.calls[0][0];
    expect(clientId).toBe("client-1");
    callback({});
    expect(onIdToken).not.toHaveBeenCalled();
    callback({ credential: "id-token" });
    expect(onIdToken).toHaveBeenCalledWith("id-token");
  });
});
