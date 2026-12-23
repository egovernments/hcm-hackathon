import { renderHook, waitFor } from "@testing-library/react";
import { campaign } from "../../../tests/features/calendar-view/fixtures";

jest.mock("./countries", () => ({
  ...jest.requireActual("./countries"),
  loadWorld: jest.fn(),
}));

const { loadWorld } = require("./countries");
const { useCountries } = require("./useCalendarData");

// A small square country around (lng, lat), enough for the resolver's centroid.
const square = (iso, name, lng, lat) => ({
  type: "Feature",
  properties: { iso, name },
  geometry: { type: "Polygon", coordinates: [[[lng - 1, lat - 1], [lng - 1, lat + 1], [lng + 1, lat + 1], [lng + 1, lat - 1], [lng - 1, lat - 1]]] },
});

const list = [campaign({ countryKey: "nigeria" }), campaign({ id: "c2", countryKey: "TCD" }), campaign({ id: "c3", countryKey: "nigeria" }), campaign({ id: "c4", countryKey: "" })];

describe("useCountries", () => {
  it("lists each named country once, sorted, and names the ones without a country", async () => {
    loadWorld.mockResolvedValue([square("NGA", "Nigeria", 8, 9), square("TCD", "Chad", 18, 15)]);
    const { result } = renderHook(() => useCountries(list));
    await waitFor(() => expect(result.current.world).toHaveLength(2));
    expect(result.current.countries.map((c) => [c.key, c.name, c.code])).toEqual([
      ["TCD", "Chad", "TCD"],
      ["nigeria", "Nigeria", "NGA"],
    ]);
    expect(result.current.countryName("")).toBe("SHCC_COUNTRY_NOT_GIVEN");
    expect(result.current.countryName("nigeria")).toBe("Nigeria");
  });

  it("still names countries when the world outline fails to load, with no globe", async () => {
    loadWorld.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useCountries(list));
    await waitFor(() => expect(result.current.world).toBeUndefined());
    expect(result.current.countries.map((c) => c.name)).toEqual(["Nigeria", "Tcd"]);
  });
});
