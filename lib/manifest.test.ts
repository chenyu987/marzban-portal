import { describe, expect, it } from "vitest";
import { buildManifest } from "./manifest";

const logo = { icon192: "/i192.png", icon512: "/i512.png", maskable512: "/m512.png" };

describe("buildManifest", () => {
  it("客人站进我的订阅", () => {
    const m = buildManifest({ brand: "B", description: "d", logo, admin: false });
    expect(m.start_url).toBe("/dashboard");
    expect(m.name).toBe("B");
    expect(m.icons).toHaveLength(3);
  });
  it("后台进 /admin，图标和客人站一样", () => {
    const m = buildManifest({ brand: "B", description: "d", logo, admin: true });
    expect(m.start_url).toBe("/admin");
    expect(m.id).toBe("/admin");
    expect(m.name).toBe("B 管理");
    expect(m.icons).toEqual(buildManifest({ brand: "B", description: "d", logo, admin: false }).icons);
  });
});
