import { describe, expect, it } from "vitest";
import { activeDowns, decodeState, encodeState, parseFailoverMode, planFailover, splitStateTarget, stateTarget, type FailoverInput, type SourceState } from "./failover";
import type { DnsRecord } from "./dns-switch";

// 公开仓库的检查不许出现 IP 地址字面量（scripts/check-public.sh），测试里拼出来
const ip = (n: number) => ["203", "0", "113", n].join(".");
const rec = (name: string, content: string, proxied = false): DnsRecord => ({ id: name, name, type: "A", content, ttl: 60, proxied });

const NOW = 1_800_000_000;
const TOKYO = ip(10);
const SEOUL = ip(20);
const SB1 = ip(90);
const SB2 = ip(91);

const down = (source: string, host: string, at: string | null, ago = 20 * 60): SourceState => ({ source, host, down: true, ip: at, since: NOW - ago });

function base(over: Partial<FailoverInput> = {}): FailoverInput {
  return {
    now: NOW,
    mode: "on",
    sources: [
      { name: "电信", lastSeen: NOW - 60 },
      { name: "联通", lastSeen: NOW - 60 },
    ],
    states: [],
    records: [rec("a.example.com", TOKYO), rec("b.example.com", SEOUL)],
    hosts: {
      "VLESS A": [{ address: "a.example.com", port: 443 }],
      "VLESS B": [{ address: "b.example.com", port: 443 }],
    },
    inbounds: [
      { tag: "VLESS A", port: 443 },
      { tag: "VLESS B", port: 9444 },
    ],
    standbys: [{ name: "备用 1", ip: SB1, lastSeen: NOW - 10 }],
    recent: [],
    nodeNames: { [TOKYO]: "东京", [SEOUL]: "首尔", [SB1]: "备用 1", [SB2]: "备用 2" },
    ...over,
  };
}
const bothDown = (host = "a.example.com", at = TOKYO, ago = 20 * 60) => [down("电信", host, at, ago), down("联通", host, at, ago)];

describe("parseFailoverMode", () => {
  it("没配或写错都当 off", () => {
    expect(parseFailoverMode(undefined)).toBe("off");
    expect(parseFailoverMode("yes")).toBe("off");
    expect(parseFailoverMode(" ON ")).toBe("on");
    expect(parseFailoverMode("notify")).toBe("notify");
  });
});

describe("状态的存取", () => {
  it("encode / decode 来回一致，坏数据返回 null", () => {
    const s = { down: true, ip: TOKYO, since: 123 };
    expect(decodeState("电信", "a.example.com", encodeState(s))).toEqual({ source: "电信", host: "a.example.com", ...s });
    expect(decodeState("电信", "a", "not json")).toBeNull();
    expect(decodeState("电信", "a", null)).toBeNull();
  });
  it("target 用全角竖线拼，来源名里有竖线也拆得开", () => {
    expect(splitStateTarget(stateTarget("家里｜联通", "A.Example.com"))).toEqual({ source: "家里｜联通", host: "a.example.com" });
    expect(splitStateTarget("没有竖线")).toBeNull();
  });
});

describe("activeDowns", () => {
  it("只列还算数的：已恢复的、不在配置里的来源、过期的微林都不列，新的在前", () => {
    const sources = [{ name: "家里-联通" }, { name: "微林-电信", eventOnly: true }];
    const states: SourceState[] = [
      down("家里-联通", "a.example.com", TOKYO, 3 * 86400),
      { ...down("家里-联通", "b.example.com", SEOUL), down: false },
      down("微林-电信", "a.example.com", TOKYO, 60),
      down("微林-电信", "b.example.com", SEOUL, 30 * 60),
      down("已删掉的", "a.example.com", TOKYO, 60),
    ];
    expect(activeDowns(states, sources, NOW).map((s) => `${s.source}|${s.host}`)).toEqual(["微林-电信|a.example.com", "家里-联通|a.example.com"]);
  });
});

describe("planFailover", () => {
  it("两个来源都说连不上、够 15 分钟、备用机空着 → 切", () => {
    const out = planFailover(base({ states: bothDown() }));
    expect(out).toEqual([
      expect.objectContaining({ kind: "switch", from: TOKYO, standby: "备用 1", ip: SB1, label: "东京", role: { inbound: "VLESS A", port: 443, public: 443 } }),
    ]);
  });

  it("off 档什么都不做；只有一个来源时也不做", () => {
    expect(planFailover(base({ mode: "off", states: bothDown() }))).toEqual([]);
    expect(planFailover(base({ sources: [{ name: "电信", lastSeen: NOW }], states: [down("电信", "a.example.com", TOKYO)] }))).toEqual([]);
  });

  it("notify 档只推送「会怎么切」", () => {
    const out = planFailover(base({ mode: "notify", states: bothDown() }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "notice", key: `dry|a.example.com|${TOKYO}` });
    expect((out[0] as { text: string }).text).toContain("备用 1");
  });

  it("只有一个来源说连不上、另一个在线 → 不切也不推（线路问题）", () => {
    expect(planFailover(base({ states: [down("电信", "a.example.com", TOKYO)] }))).toEqual([]);
  });

  it("另一个来源离线 → 推送说明没切的原因", () => {
    const out = planFailover(
      base({
        sources: [
          { name: "电信", lastSeen: NOW - 60 },
          { name: "联通", lastSeen: NOW - 3600 },
        ],
        states: [down("电信", "a.example.com", TOKYO)],
      }),
    );
    expect(out).toEqual([expect.objectContaining({ kind: "notice", key: `offline|a.example.com|${TOKYO}` })]);
  });

  it("两个来源说的不是同一个 IP（域名已经换过）→ 不算", () => {
    expect(planFailover(base({ states: [down("电信", "a.example.com", TOKYO), down("联通", "a.example.com", ip(99))] }))).toEqual([]);
  });

  it("不到 15 分钟不切", () => {
    expect(planFailover(base({ states: bothDown("a.example.com", TOKYO, 5 * 60) }))).toEqual([]);
  });

  it("没有 Host 在用、橙色云朵、停用的 Host 都不切", () => {
    const hosts = { "VLESS A": [{ address: "a.example.com", port: 443, is_disabled: true }] };
    expect(planFailover(base({ hosts, states: bothDown() }))).toEqual([]);
    expect(planFailover(base({ records: [rec("a.example.com", TOKYO, true)], states: bothDown() }))).toEqual([]);
  });

  it("备用机离线、已经在顶替别人、22 端口也被墙 → 没有空闲备用机", () => {
    const offline = planFailover(base({ standbys: [{ name: "备用 1", ip: SB1, lastSeen: NOW - 600 }], states: bothDown() }));
    expect(offline).toEqual([expect.objectContaining({ kind: "notice", key: `nostandby|a.example.com|${TOKYO}` })]);

    const busy = planFailover(base({ records: [rec("a.example.com", TOKYO), rec("b.example.com", SB1)], states: bothDown() }));
    expect(busy).toEqual([expect.objectContaining({ kind: "notice", key: `nostandby|a.example.com|${TOKYO}` })]);

    const blocked = planFailover(base({ states: [...bothDown(), ...bothDown(SB1, SB1)] }));
    expect(blocked).toEqual([expect.objectContaining({ kind: "notice", key: `nostandby|a.example.com|${TOKYO}` })]);
  });

  it("第一台备用机不行就用第二台", () => {
    const out = planFailover(
      base({
        standbys: [
          { name: "备用 1", ip: SB1, lastSeen: null },
          { name: "备用 2", ip: SB2, lastSeen: NOW },
        ],
        states: bothDown(),
      }),
    );
    expect(out).toEqual([expect.objectContaining({ kind: "switch", standby: "备用 2", ip: SB2 })]);
  });

  it("两个节点同时被墙、只有一台备用机 → 切第一个，第二个推送没有备用机", () => {
    const out = planFailover(base({ states: [...bothDown(), ...bothDown("b.example.com", SEOUL)] }));
    expect(out).toEqual([
      expect.objectContaining({ kind: "switch", label: "东京" }),
      expect.objectContaining({ kind: "notice", key: `nostandby|b.example.com|${SEOUL}` }),
    ]);
  });

  it("同一个节点 24 小时内只自动切一次，全部 1 小时内最多 2 次", () => {
    const perHost = planFailover(base({ states: bothDown(), recent: [{ host: "a.example.com", at: NOW - 3 * 3600 }] }));
    expect(perHost).toEqual([expect.objectContaining({ kind: "notice", key: `limit|a.example.com|${TOKYO}` })]);
    const global = planFailover(
      base({
        states: bothDown(),
        recent: [
          { host: "x.example.com", at: NOW - 600 },
          { host: "y.example.com", at: NOW - 1200 },
        ],
      }),
    );
    expect(global).toEqual([expect.objectContaining({ kind: "notice", key: `global|a.example.com|${TOKYO}` })]);
  });

  describe("只报不恢复的来源（微林）", () => {
    const vx = [
      { name: "微林-电信", lastSeen: NOW, eventOnly: true },
      { name: "微林-联通", lastSeen: NOW, eventOnly: true },
    ];
    const vxDown = (ago: number, host = "a.example.com", at = TOKYO) => [down("微林-电信", host, at, ago), down("微林-联通", host, at, ago)];

    it("两条线路都刚报 → 不用等 15 分钟就切", () => {
      expect(planFailover(base({ sources: vx, states: vxDown(60) }))).toEqual([expect.objectContaining({ kind: "switch", ip: SB1 })]);
    });

    it("报了超过 20 分钟就不算（收不到恢复通知，当它已经好了）", () => {
      expect(planFailover(base({ sources: vx, states: vxDown(25 * 60) }))).toEqual([]);
      // 一条是很久以前抖的，另一条刚报：也不算两条都连不上
      const states = [down("微林-电信", "a.example.com", TOKYO, 3 * 86400), down("微林-联通", "a.example.com", TOKYO, 60)];
      expect(planFailover(base({ sources: vx, states }))).toEqual([]);
    });

    it("切到备用机后两条线路又都报备用机的 IP 连不上 → 提醒备用机也连不上，不再切", () => {
      const records = [rec("a.example.com", SB1), rec("b.example.com", SEOUL)];
      const states = vxDown(60, "a.example.com", SB1);
      expect(planFailover(base({ sources: vx, records, states, recent: [{ host: "a.example.com", at: NOW - 600 }] }))).toEqual([
        expect.objectContaining({ kind: "notice", key: `standby-down|a.example.com|${SB1}` }),
      ]);
    });

    it("手动切回原 IP 以后，切之前的「连不上」作废（2026-11-20 大阪演练切回时发现）", () => {
      // 10 分钟前两条线路都报了原 IP 连不上，3 分钟前后台手动把域名切回原 IP
      const states = vxDown(10 * 60);
      expect(planFailover(base({ sources: vx, states, lastSwitch: { "a.example.com": NOW - 3 * 60 } }))).toEqual([]);
      // 切回以后又报了一次（真的又连不上了）→ 照常切
      expect(planFailover(base({ sources: vx, states: vxDown(60), lastSwitch: { "a.example.com": NOW - 3 * 60 } }))).toEqual([
        expect.objectContaining({ kind: "switch" }),
      ]);
      // 别的域名改过不影响这个
      expect(planFailover(base({ sources: vx, states, lastSwitch: { "b.example.com": NOW - 60 } }))).toEqual([expect.objectContaining({ kind: "switch" })]);
    });

    it("配了检测机但它离线（电脑关机）：不投票，微林两条线路都报就切", () => {
      const sources = [...vx, { name: "家里-联通", lastSeen: NOW - 3600 }];
      expect(planFailover(base({ sources, states: vxDown(60) }))).toEqual([
        expect.objectContaining({ kind: "switch", sources: ["微林-电信", "微林-联通"] }),
      ]);
    });

    it("和国内检测机混用：检测机那边还是要等够 15 分钟", () => {
      const sources = [...vx, { name: "家里-联通", lastSeen: NOW - 60 }];
      expect(planFailover(base({ sources, states: [...vxDown(60), down("家里-联通", "a.example.com", TOKYO, 5 * 60)] }))).toEqual([]);
      expect(planFailover(base({ sources, states: [...vxDown(60), down("家里-联通", "a.example.com", TOKYO, 16 * 60)] }))).toEqual([
        expect.objectContaining({ kind: "switch" }),
      ]);
    });
  });

  it("切到备用机 30 分钟后检测还是没报恢复 → 提醒备用机可能也不通", () => {
    const records = [rec("a.example.com", SB1), rec("b.example.com", SEOUL)];
    const states = bothDown("a.example.com", TOKYO, 3600);
    const out = planFailover(base({ records, states, recent: [{ host: "a.example.com", at: NOW - 40 * 60 }] }));
    expect(out).toEqual([expect.objectContaining({ kind: "notice", key: `stuck|a.example.com|${SB1}` })]);
    // 刚切过去 10 分钟，还在等
    expect(planFailover(base({ records, states, recent: [{ host: "a.example.com", at: NOW - 10 * 60 }] }))).toEqual([]);
  });
});
