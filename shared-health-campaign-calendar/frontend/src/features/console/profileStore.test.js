import { act, renderHook } from "@testing-library/react";
import { displayName, loadProfile, needsSetup, saveProfile, useLocalProfile } from "./profileStore";

describe("profileStore", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps each partner's own profile", () => {
    expect(loadProfile("u1")).toEqual({ name: "", language: "en", country: "" });
    expect(saveProfile("u1", { name: "Amina" })).toBe(true);
    saveProfile("u1", { country: "KEN" });
    expect(loadProfile("u1")).toEqual({ name: "Amina", language: "en", country: "KEN" });
    expect(loadProfile("u2").name).toBe("");
    expect(saveProfile(undefined, { name: "x" })).toBe(false);
  });

  it("drops a logo an earlier version kept in the browser", () => {
    window.localStorage.setItem("shcc-profile-u1", JSON.stringify({ name: "Amina", logo: "data:image/png;base64,x" }));
    expect(loadProfile("u1")).toEqual({ name: "Amina", language: "en", country: "" });
    saveProfile("u1", { country: "KEN" });
    expect(window.localStorage.getItem("shcc-profile-u1")).not.toContain("logo");
  });

  it("updates pages that show the profile", () => {
    const { result } = renderHook(() => useLocalProfile("u1"));
    expect(result.current.name).toBe("");
    act(() => {
      saveProfile("u1", { name: "Amina" });
    });
    expect(result.current.name).toBe("Amina");
  });

  it("asks new partners to set up, and greets them by the name they chose", () => {
    expect(needsSetup(null)).toBe(false);
    expect(needsSetup({ organisation: " " })).toBe(true);
    expect(needsSetup({ organisation: "Helping Hands" })).toBe(false);
    expect(displayName({ name: "Amina Bello" }, { name: "" })).toBe("Amina Bello");
    expect(displayName({ name: "Amina Bello" }, { name: "Mina" })).toBe("Mina");
  });
});
