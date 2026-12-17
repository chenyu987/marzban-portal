import { describe, expect, it } from "vitest";
import { AI_RULES, AUTO_GROUP, CLASH_RULES, SHADOWROCKET_AI_RULES, clashVergeImport, hiddifyImport, detectPlatform, primaryApp, shadowrocketImport, shadowrocketQr } from "./clients";

describe("客户端", () => {
  it("Shadowrocket 的 AI 规则：一行一条、都走 AI 分组、和 Clash 的 AI 名单一样多", () => {
    const lines = SHADOWROCKET_AI_RULES.split("\n");
    expect(lines).toHaveLength(AI_RULES.length);
    for (const l of lines) expect(l).toMatch(/^(DOMAIN|DOMAIN-SUFFIX),[^,\s]+,AI$/);
    expect(lines).toContain("DOMAIN-SUFFIX,chatgpt.com,AI");
    expect(lines).toContain("DOMAIN-SUFFIX,claude.ai,AI");
  });

  it("Shadowrocket 导入链接里是订阅链接的 base64", () => {
    const url = "https://sub.example.com:8000/sub/abc";
    expect(shadowrocketImport(url, "例子.com")).toBe(`shadowrocket://add/sub://${btoa(url)}?remark=${encodeURIComponent("例子.com")}`);
  });

  it("Shadowrocket 二维码是 sub://<base64>#名字，扫进去不显示域名", () => {
    const url = "https://sub.example.com:8000/sub/abc";
    expect(shadowrocketQr(url, "例子.com")).toBe(`sub://${btoa(url)}#${encodeURIComponent("例子.com")}`);
  });

  it("三个客户端导入后订阅都叫传进来的名字", () => {
    const url = "https://sub.example.com:8000/sub/abc";
    for (const link of [shadowrocketImport(url, "例子.com"), clashVergeImport(url, "例子.com"), hiddifyImport(url, "例子.com")]) expect(link).toContain(encodeURIComponent("例子.com"));
  });

  it("Clash 规则的组名和 Marzban 默认模板一致（♻ 后面带 U+FE0F）", () => {
    expect(AUTO_GROUP).toBe("♻️ Automatic");
    expect([...AUTO_GROUP][1]).toBe("️");
    expect(CLASH_RULES).toContain(`MATCH,${AUTO_GROUP}`);
  });

  it("ChatGPT 和 Claude 都走代理（回国用的人多）", () => {
    for (const d of ["openai.com", "chatgpt.com", "anthropic.com", "claude.ai", "claude.com", "claudeusercontent.com"]) {
      expect(CLASH_RULES).toContain(`DOMAIN-SUFFIX,${d},${AUTO_GROUP}`);
    }
    // 国内直连要在兜底规则前面，不然全走代理
    expect(CLASH_RULES.indexOf("GEOIP,CN,DIRECT")).toBeLessThan(CLASH_RULES.indexOf("MATCH,"));
  });

  it("主流海外 AI 都走节点，国内 AI 直连", () => {
    for (const d of ["gemini.google.com", "copilot.microsoft.com", "grok.com", "perplexity.ai", "cursor.com"]) {
      expect(CLASH_RULES).toContain(`DOMAIN-SUFFIX,${d},${AUTO_GROUP}`);
    }
    expect(CLASH_RULES).toContain("DOMAIN-SUFFIX,deepseek.com,DIRECT");
    // 每条规则一行、两个空格缩进，YAML 才认
    expect(CLASH_RULES.split("\n").slice(1, -1).every((l) => l.startsWith("  - "))).toBe(true);
  });

  it("Steam 下载直连，不走节点（一个游戏几十 G）", () => {
    for (const r of ["DOMAIN-SUFFIX,steamcontent.com,DIRECT", "DOMAIN,dl.steam.clngaa.com,DIRECT", "DOMAIN,st.dl.eccdnx.com,DIRECT", "DOMAIN,xz.pphimalayanrt.com,DIRECT"]) {
      expect(CLASH_RULES).toContain(r);
      expect(CLASH_RULES.indexOf(r)).toBeLessThan(CLASH_RULES.indexOf("MATCH,"));
    }
  });

  it("按 User-Agent 认设备", () => {
    expect(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ios");
    // 订阅页的大按钮跟着设备换：iPhone Shadowrocket、Mac 和 Windows Clash Verge、安卓 Hiddify，看不出来给 Shadowrocket
    expect(primaryApp("ios")).toBe("shadowrocket");
    expect(primaryApp("mac")).toBe("clash");
    expect(primaryApp("windows")).toBe("clash");
    expect(primaryApp("android")).toBe("hiddify");
    expect(primaryApp(null)).toBe("shadowrocket");
    expect(detectPlatform("Mozilla/5.0 (Linux; Android 14)")).toBe("android");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
  });
});
