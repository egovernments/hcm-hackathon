import { LOGO_MAX_BYTES, logoProblem, logoSrc, readLogo } from "./logo";

describe("logo", () => {
  it("puts the service's address in front of a logo path", () => {
    expect(logoSrc("/v1/partners/u1/logo?v=1")).toBe("/campaign-calendar/v1/partners/u1/logo?v=1");
    expect(logoSrc(undefined)).toBe("");
  });

  it("takes PNG, SVG and JPG files of at most 512 KB", () => {
    expect(logoProblem({ type: "image/png", size: LOGO_MAX_BYTES })).toBeNull();
    expect(logoProblem({ type: "image/svg+xml", size: 10 })).toBeNull();
    expect(logoProblem({ type: "image/jpeg", size: LOGO_MAX_BYTES + 1 })).toBe("size");
    expect(logoProblem({ type: "image/gif", size: 10 })).toBe("type");
  });

  it("reads a file as a data URL", async () => {
    await expect(readLogo(new File(["png"], "a.png", { type: "image/png" }))).resolves.toBe("data:image/png;base64,cG5n");
  });
});
