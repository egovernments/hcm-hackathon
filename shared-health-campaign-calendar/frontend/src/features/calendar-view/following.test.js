import { isFollowing, rememberFollowing } from "./following";

afterEach(() => window.localStorage.clear());

describe("following", () => {
  it("remembers and forgets places, never an empty one", () => {
    expect(isFollowing("Chad")).toBe(false);
    rememberFollowing("Chad", true);
    rememberFollowing("Chad", true);
    rememberFollowing("", true);
    expect(isFollowing("Chad")).toBe(true);
    expect(isFollowing("")).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("shcc-following"))).toEqual(["Chad"]);
    rememberFollowing("Chad", false);
    expect(isFollowing("Chad")).toBe(false);
  });

  it("reads a damaged or blocked store as nothing followed", () => {
    window.localStorage.setItem("shcc-following", "{not json");
    expect(isFollowing("Chad")).toBe(false);
    window.localStorage.setItem("shcc-following", JSON.stringify({ Chad: true }));
    expect(isFollowing("Chad")).toBe(false);
    const set = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => rememberFollowing("Chad", true)).not.toThrow();
    set.mockRestore();
  });
});
