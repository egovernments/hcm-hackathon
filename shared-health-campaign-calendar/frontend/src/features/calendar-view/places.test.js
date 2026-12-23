import { placePath, placesOf } from "./places";

describe("placesOf", () => {
  it("groups districts under their state, and leaves out the levels above them", () => {
    expect(placesOf(["india", "india/karnataka", "india/karnataka/bangalore", "india/karnataka/bellary", "india/goa"])).toEqual({
      groups: [
        { parent: "Karnataka", names: ["Bangalore", "Bellary"] },
        { parent: "", names: ["Goa"] },
      ],
      more: 0,
    });
  });

  it("stops at the most names and counts the rest", () => {
    const keys = Array.from({ length: 11 }, (_, i) => `nigeria/kano/place ${i}`);
    const { groups, more } = placesOf(keys, 8);
    expect(groups[0].names).toHaveLength(8);
    expect(more).toBe(3);
  });

  it("leaves out codes that have no name", () => {
    expect(placesOf(["IN_KA_001", "INA"])).toEqual({ groups: [], more: 0 });
  });
});

describe("placePath", () => {
  it("writes a place from the country down, and keeps a code as it is", () => {
    expect(placePath("sierra leone/eastern province/kono")).toBe("Sierra Leone / Eastern Province / Kono");
    expect(placePath("IN_KA_001")).toBe("IN_KA_001");
  });
});
