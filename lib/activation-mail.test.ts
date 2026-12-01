import { describe, expect, it } from "vitest";
import { activationMail } from "./activation-mail";
import { formatExpire } from "./format";
import { site } from "@/site.config";

const expire = 1767196800; // 2026-01-01 00:00 北京时间前后，具体格式交给 formatExpire

describe("activationMail", () => {
  it("新开：标题说已开通，写订阅编号、到期时间、我的订阅和教程链接", () => {
    const { subject, text } = activationMail("zh", { kind: "new", planName: "Basic 月付", code: "AB12CD34", expire });
    expect(subject).toBe(`${site.brand} 订阅已开通`);
    expect(text).toContain("Basic 月付 已经开通，订阅编号 AB12-CD34");
    expect(text).toContain(`到期时间：${formatExpire(expire, "zh")}（北京时间）`);
    expect(text).toContain(new URL("/dashboard", site.siteUrl).toString());
    expect(text).toContain(new URL("/tutorial", site.siteUrl).toString());
  });

  it("续期：不用重新导入，不放教程", () => {
    const { subject, text } = activationMail("zh", { kind: "renew", planName: "Pro 季付", code: "AB12CD34", expire });
    expect(subject).toContain("已续费");
    expect(text).toContain("不用重新导入");
    expect(text).toContain(formatExpire(expire, "zh"));
    expect(text).not.toContain("/tutorial");
  });

  it("升级：到期时间不变", () => {
    const { subject, text } = activationMail("zh", { kind: "upgrade", planName: "Pro", code: "AB12CD34", expire });
    expect(subject).toContain("已升级");
    expect(text).toContain("升级到 Pro，到期时间不变");
  });

  it("永不到期、英文", () => {
    expect(activationMail("zh", { kind: "new", planName: "x", code: null, expire: null }).text).toContain("到期时间：永不到期");
    const { subject, text } = activationMail("en", { kind: "new", planName: "Basic", code: "AB12CD34", expire });
    expect(subject).toContain("is active");
    expect(text).toContain(`Expires: ${formatExpire(expire, "en")} (Beijing time)`);
  });
});
