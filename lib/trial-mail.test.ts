import { describe, expect, it } from "vitest";
import { trialEndingMail } from "./trial-mail";
import { site } from "@/site.config";

describe("trialEndingMail", () => {
  it("写清几条加速线路、几点结束、原套餐不受影响，附升级链接", () => {
    const { subject, text } = trialEndingMail("zh", { code: "AB12CD34", username: "wx_1", until: 1_800_000_000, nodes: 2 });
    expect(subject).toBe(`${site.brand} 加速试用明天结束`);
    expect(text).toContain("AB12-CD34");
    expect(text).toContain("2 条加速线路");
    expect(text).toContain("原来套餐里的线路照常使用");
    expect(text).toContain(new URL("/plans/upgrade?sub=wx_1", site.siteUrl).toString());
  });
  it("英文", () => {
    expect(trialEndingMail("en", { code: null, username: "u", until: 1_800_000_000, nodes: 1 }).subject).toContain("trial ends tomorrow");
  });
});
