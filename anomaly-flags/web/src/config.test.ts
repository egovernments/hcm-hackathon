import { expect, it } from "vitest";
import { config } from "./config";

it("asks for map tiles from a host the server's security policy allows (img-src https://*.tile.openstreetmap.org)", () => {
  const host = new URL(config.map.tilesUrl.replace("{s}", "a")).hostname;
  expect(host).toMatch(/^[a-c]\.tile\.openstreetmap\.org$/);
});
