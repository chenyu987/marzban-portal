import { describe, expect, it } from "vitest";
import { isNewVersion } from "./version";

describe("isNewVersion", () => {
  it("线上版本号变了才提示", () => {
    expect(isNewVersion("1", "2")).toBe(true);
    expect(isNewVersion("1", "1")).toBe(false);
  });
  it("拿不到版本号时不提示", () => {
    expect(isNewVersion("1", "")).toBe(false);
    expect(isNewVersion("1", null)).toBe(false);
    expect(isNewVersion(undefined, "2")).toBe(false);
  });
});
