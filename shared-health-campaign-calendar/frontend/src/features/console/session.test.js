import { authed, getToken, setToken, signOut, SIGNED_OUT } from "./session";

describe("partner session", () => {
  it("keeps the calendar token for this tab", () => {
    expect(getToken()).toBeNull();
    setToken("tok");
    expect(getToken()).toBe("tok");
    expect(window.sessionStorage.getItem("shcc-partner-token")).toBe("tok");
  });

  it("signs out: forgets the token and tells the console", () => {
    const heard = jest.fn();
    window.addEventListener(SIGNED_OUT, heard);
    setToken("tok");
    signOut();
    expect(getToken()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(SIGNED_OUT, heard);
  });

  it("calls with the token and passes the answer on", async () => {
    setToken("tok");
    const fn = jest.fn(() => Promise.resolve("ok"));
    await expect(authed(fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledWith("tok");
  });

  it("signs out when the service says the sign-in is no longer valid", async () => {
    setToken("tok");
    const error = Object.assign(new Error("expired"), { status: 401 });
    await expect(authed(() => Promise.reject(error))).rejects.toBe(error);
    expect(getToken()).toBeNull();
  });

  it("keeps the sign-in for other errors", async () => {
    setToken("tok");
    await expect(authed(() => Promise.reject(Object.assign(new Error("x"), { status: 500 })))).rejects.toThrow("x");
    expect(getToken()).toBe("tok");
  });

  it("copes with blocked storage", () => {
    const get = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const remove = jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getToken()).toBeNull();
    expect(() => setToken("tok")).not.toThrow();
    expect(() => signOut()).not.toThrow();
    get.mockRestore();
    set.mockRestore();
    remove.mockRestore();
  });
});
