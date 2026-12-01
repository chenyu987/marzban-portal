import { describe, expect, it } from "vitest";
import { agoText, lossLevel, matchNodes, mergeUptime, niceMax, parseChart, parseMonitors, parseSnapshot } from "./vx-monitor";

// 公开仓库的检查不许出现 IP 地址字面量（scripts/check-public.sh），测试里拼出来
const ip = (n: number) => ["203", "0", "113", n].join(".");

// 照 2026-11-21 实测的 vxping_list_monitors 一项的样子
const raw = (o: Record<string, unknown>) => ({
  id: 1,
  name: "东京-电信",
  destination: "a.example.com:443",
  kind: "cname",
  cname_ips: JSON.stringify({ v4: [ip(10)], v6: [] }),
  avg: 302,
  lost: 12,
  status: "ok",
  uptime_24h: { layer: ["green", "blue", "red", "gray"], text: ["2026-11-20 05:23:49 可用性：高", "2026-11-20 06:23:49 可用性：中", "x", "2026-11-20 08:23:49 可用性：无"] },
  ...o,
});

describe("parseMonitors", () => {
  it("只留节点页要用的几项，线路从名字横线后面认", () => {
    expect(parseMonitors([raw({})])).toEqual([
      {
        id: 1,
        name: "东京-电信",
        group: "东京",
        line: "电信",
        host: "a.example.com",
        port: 443,
        ips: [ip(10)],
        avg: 302,
        lost: 12,
        ok: true,
        up: "gbrn",
        upAt: ["11-20 05:23", "11-20 06:23", "", "11-20 08:23"],
      },
    ]);
  });
  it("地址本身是 IP 时就用它；认不出线路时线路和分组都是整个名字；坏数据跳过", () => {
    const [a, b] = parseMonitors([
      raw({ id: 2, name: "备用1-联通", destination: `${ip(30)}:22`, kind: "ip", cname_ips: "" }),
      raw({ id: 3, name: "随便测测", destination: "B.Example.com", cname_ips: "not json", avg: "88", lost: null, status: "pause", uptime_24h: null }),
      raw({ id: null }),
      raw({ destination: "http://x" }),
      null,
    ]);
    expect(a).toMatchObject({ group: "备用1", line: "联通", host: ip(30), port: 22, ips: [ip(30)] });
    expect(b).toMatchObject({ group: "随便测测", line: "随便测测", host: "b.example.com", port: null, ips: [], avg: 88, lost: null, ok: false, up: "", upAt: [] });
    expect(parseMonitors({ not: "array" })).toEqual([]);
  });
  it("可用性只留最近 24 格", () => {
    const layer = Array.from({ length: 30 }, (_, i) => (i < 6 ? "red" : "green"));
    expect(parseMonitors([raw({ uptime_24h: { layer, text: [] } })])[0].up).toBe("g".repeat(24));
  });
});

describe("parseSnapshot", () => {
  it("存坏了当没有", () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot("{")).toBeNull();
    expect(parseSnapshot('{"at":1}')).toBeNull();
    expect(parseSnapshot('{"at":1,"okAt":1,"error":null,"monitors":[]}')).toEqual({ at: 1, okAt: 1, error: null, monitors: [] });
  });
});

describe("lossLevel", () => {
  it("5% 以内绿、15% 以内黄、更多红；停了或没数据灰", () => {
    expect(lossLevel({ ok: true, lost: 0, avg: 1 })).toBe("ok");
    expect(lossLevel({ ok: true, lost: 5, avg: 1 })).toBe("ok");
    expect(lossLevel({ ok: true, lost: 12, avg: 1 })).toBe("warn");
    expect(lossLevel({ ok: true, lost: 20, avg: 1 })).toBe("bad");
    expect(lossLevel({ ok: false, lost: 0, avg: 1 })).toBe("none");
    expect(lossLevel({ ok: true, lost: null, avg: null })).toBe("none");
  });
});

describe("matchNodes", () => {
  const mons = parseMonitors([
    raw({ id: 1, name: "东京-联通" }),
    raw({ id: 2, name: "东京-电信" }),
    raw({ id: 3, name: "首尔-电信", destination: "c.example.com:443", cname_ips: JSON.stringify({ v4: [ip(20)] }) }),
    raw({ id: 4, name: "加速大阪-联通", destination: "relay.example.com:6005", cname_ips: JSON.stringify({ v4: [ip(40)] }) }),
    raw({ id: 5, name: "加速大阪-电信", destination: "relay.example.com:6005", cname_ips: JSON.stringify({ v4: [ip(40)] }) }),
    raw({ id: 6, name: "备用1-电信", destination: `${ip(30)}:22`, cname_ips: "" }),
  ]);
  it("按 IP 对到节点，电信排前面；对不上的按名字分组", () => {
    const { byNode, others } = matchNodes(mons, [
      { id: 7, address: ip(10) },
      { id: 8, address: ` ${ip(20)} ` },
      { id: 9, address: "nothing.example.com" },
    ]);
    expect(byNode.get(7)!.map((m) => m.name)).toEqual(["东京-电信", "东京-联通"]);
    expect(byNode.get(8)!.map((m) => m.name)).toEqual(["首尔-电信"]);
    expect(byNode.has(9)).toBe(false);
    expect(others.map((g) => [g.group, g.mons.map((m) => m.line)])).toEqual([
      ["加速大阪", ["电信", "联通"]],
      ["备用1", ["电信"]],
    ]);
  });
  it("节点地址是域名时按监测地址对", () => {
    expect(matchNodes(mons, [{ id: 1, address: "relay.example.com" }]).byNode.get(1)!.map((m) => m.id)).toEqual([5, 4]);
  });
});

describe("mergeUptime", () => {
  it("每小时取最差的那条线路，没数据不算差；长度不一样时右对齐", () => {
    const cells = mergeUptime([
      { line: "电信", up: "ggbr", upAt: ["a", "b", "c", "d"] },
      { line: "联通", up: "nyg", upAt: ["", "y", "z"] },
    ]);
    expect(cells.map((c) => c.c).join("")).toBe("ggyr");
    expect(cells[2]).toEqual({ c: "y", at: "c", detail: "电信 中 / 联通 低" });
    expect(cells[1].detail).toBe("电信 高 / 联通 没数据");
    expect(mergeUptime([])).toEqual([]);
  });
});

describe("agoText", () => {
  it("中英文", () => {
    expect(agoText(1000, 1030)).toBe("刚刚");
    expect(agoText(1000, 1000 + 3 * 60)).toBe("3 分钟前");
    expect(agoText(1000, 1000 + 65 * 60)).toBe("1 小时 5 分钟前");
    expect(agoText(1000, 1000 + 120 * 60)).toBe("2 小时前");
    expect(agoText(1000, 1000 + 3 * 60, "en")).toBe("3 min ago");
    expect(agoText(1000, 1000 + 65 * 60, "en")).toBe("1 h 5 min ago");
    expect(agoText(1000, 1000 + 120 * 60, "en")).toBe("2 h ago");
  });
});

describe("parseChart", () => {
  it("去掉曲线开头的标签，和时间点对齐", () => {
    const c = parseChart({ avg: ["data1", 476, 546], lost: ["data1", 22, "24"], max: ["data3", 1336, 1312], min: ["data2", 146, 146], time: ["11-21 20:43", "11-21 20:58"] });
    expect(c).toEqual({ time: ["11-21 20:43", "11-21 20:58"], avg: [476, 546], lost: [22, 24], max: [1336, 1312], min: [146, 146] });
  });
  it("曲线少了前面补空、多了截掉开头；缺曲线全是空；没有时间不认", () => {
    const c = parseChart({ avg: ["data1", 5], lost: [1, 2, 3], time: ["a", "b"] });
    expect(c).toEqual({ time: ["a", "b"], avg: [null, 5], lost: [2, 3], max: [null, null], min: [null, null] });
    expect(parseChart({ avg: [1] })).toBeNull();
    expect(parseChart(null)).toBeNull();
  });
});

describe("niceMax", () => {
  it("往上凑整", () => {
    expect(niceMax([476, 1342])).toBe(2000);
    expect(niceMax([2100])).toBe(2500);
    expect(niceMax([22, 30], 10)).toBe(50);
    expect(niceMax([null], 10)).toBe(10);
    expect(niceMax([100])).toBe(100);
  });
});
