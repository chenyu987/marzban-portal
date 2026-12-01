import { describe, expect, it } from "vitest";
import { parseVx, vxToken } from "./vx";

describe("parseVx", () => {
  it("创建告警时的 ping", () => {
    expect(parseVx({ action: "ping" })).toEqual({ ping: true });
  });

  it("2026-11-19 实测的告警格式", () => {
    const r = parseVx({ addr: "x4n8.example.com:443", name: "东京-联通", rule: "Ping 平均值 大于 10 ms", status: "happen", time: "2026-11-19 04:07:38", values: "225" });
    expect(r).toEqual({
      alert: { source: "微林-联通", host: "x4n8.example.com", port: 443, name: "东京-联通", rule: "Ping 平均值 大于 10 ms", status: "down", rawStatus: "happen", value: "225", loss: false },
    });
  });

  it("丢包规则才算判断连不上；恢复、认不出的状态分开", () => {
    const loss = parseVx({ addr: "a.example.com:2053", name: "洛杉矶-电信", rule: "Ping 丢包率 大于 80 %", status: "happen", values: "100" });
    expect(loss).toMatchObject({ alert: { source: "微林-电信", port: 2053, status: "down", loss: true } });
    expect(parseVx({ addr: "a.example.com:443", name: "东京-电信", rule: "丢包", status: "Recovered" })).toMatchObject({ alert: { status: "up" } });
    expect(parseVx({ addr: "a.example.com:443", name: "东京-电信", rule: "丢包", status: "weird" })).toMatchObject({ alert: { status: "other", rawStatus: "weird" } });
    // 2026-11-20 首尔演练实测的恢复通知：status=wait，values 是恢复后的丢包率
    expect(parseVx({ addr: "m9ke.example.com:443", name: "首尔-联通", rule: "Ping 丢包率 大于 80 %", status: "wait", time: "2026-11-20 03:23:19", values: "11" })).toMatchObject({
      alert: { source: "微林-联通", status: "up", rawStatus: "wait", loss: true, value: "11" },
    });
  });

  it("备用机用 IP 当地址；没写端口也行", () => {
    const ip = ["203", "0", "113", "9"].join(".");
    expect(parseVx({ addr: `${ip}:22`, name: "备用1-联通", status: "happen" })).toMatchObject({ alert: { host: ip, port: 22, source: "微林-联通" } });
    expect(parseVx({ addr: "a.example.com", name: "东京-电信", status: "happen" })).toMatchObject({ alert: { port: null } });
  });

  it("名称认不出线路、地址不对、缺字段都报错", () => {
    expect(parseVx({ addr: "a.example.com:443", name: "东京", status: "happen" })).toHaveProperty("error");
    expect(parseVx({ addr: "http://a.example.com", name: "东京-电信", status: "happen" })).toHaveProperty("error");
    expect(parseVx({ addr: "a.example.com:99999", name: "东京-电信", status: "happen" })).toHaveProperty("error");
    expect(parseVx({ name: "东京-电信" })).toHaveProperty("error");
  });
});

describe("vxToken", () => {
  it("至少 24 位", () => {
    expect(vxToken("short")).toBeNull();
    expect(vxToken(undefined)).toBeNull();
    expect(vxToken(` ${"a".repeat(24)} `)).toBe("a".repeat(24));
  });
});
