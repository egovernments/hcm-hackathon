import { expect, test } from "vitest";
import { choosableAreas, withNames } from "./areas";

test("levels with a single area are passed through", async () => {
  const levels = { top: [{ code: "C" }], C: [{ code: "P" }], P: [{ code: "D1" }, { code: "D2" }] };
  const client = { boundaries: async ({ parentCode }) => ({ boundaries: levels[parentCode || "top"] }) };
  expect((await choosableAreas(client, {})).map((area) => area.code)).toEqual(["D1", "D2"]);
});

test("an area without a name takes HCM's, else keeps its code", () => {
  const t = (key) => (key === "ADMIN_D2" ? "North" : key);
  const areas = [{ code: "D1", label: "South" }, { code: "D2", label: "D2" }, { code: "D3" }];
  expect(withNames(areas, t).map((area) => area.label)).toEqual(["South", "North", "D3"]);
});
