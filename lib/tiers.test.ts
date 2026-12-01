import { describe, expect, it } from "vitest";
import type { Plan } from "../site.config.example";
import {
  addTrialInbounds,
  isRelay,
  isTrialCopy,
  parseCopies,
  relayLanding,
  trialCandidates,
  trialCopyTag,
  trialRemark,
  afterTrial,
  applyPush,
  hostLabel,
  makeInboundPlanner,
  nextCampaign,
  inboundsFor,
  initialTierMap,
  parseTierMap,
  parseTrial,
  planTier,
  tierTags,
  trialActive,
  trialTags,
  withNewTags,
  type TierMap,
  campaignOver,
  trialWindow,
  usageSummary,
  trialCopiesWanted,
} from "./tiers";

const ALL = ["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX", "VLESS RELAY"];
const MAP: TierMap = {
  "VLESS TCP REALITY": { standard: true, fast: true, premium: true },
  "VLESS OSK": { standard: true, fast: true, premium: true },
  "VLESS LAX": { standard: false, fast: true, premium: true },
  "VLESS RELAY": { standard: false, fast: false, premium: true },
};
const plan = (tier: Plan["tier"], price = 2500): Plan => ({ id: "x", name: "x", price, days: 30, dataGB: null, ip: 2, tier });
const NOW = 1_800_000_000;

describe("tierTags", () => {
  it("每一档按勾选给，管理员全给", () => {
    expect(tierTags(MAP, "standard", ALL)).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
    expect(tierTags(MAP, "fast", ALL)).toEqual(["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX"]);
    expect(tierTags(MAP, "premium", ALL)).toEqual(ALL);
    expect(tierTags(MAP, "admin", [...ALL, "VLESS NEW"])).toEqual([...ALL, "VLESS NEW"]);
  });
  it("表里没有的入站谁都不给（只有管理员）", () => {
    expect(tierTags(MAP, "premium", [...ALL, "VLESS NEW"])).toEqual(ALL);
  });
  it("Marzban 上已经没有的入站不给", () => {
    expect(tierTags(MAP, "premium", ["VLESS OSK"])).toEqual(["VLESS OSK"]);
  });
});

describe("分档表", () => {
  it("第一次按 seed 生成：没写的三档都给", () => {
    expect(initialTierMap(["VLESS OSK", "VLESS LAX"], { "VLESS LAX": ["fast", "premium"] })).toEqual({
      "VLESS OSK": { standard: true, fast: true, premium: true },
      "VLESS LAX": { standard: false, fast: true, premium: true },
    });
  });
  it("新入站登记成都不勾", () => {
    expect(withNewTags({}, ["A"])).toEqual({ A: { standard: false, fast: false, premium: false } });
  });
  it("坏掉的 JSON 当空表，不抛错；没有这一行是 null", () => {
    expect(parseTierMap("{oops")).toEqual({});
    expect(parseTierMap(null)).toBeNull();
    expect(parseTierMap('{"A":{"standard":1,"fast":true}}')).toEqual({ A: { standard: false, fast: true, premium: false } });
  });
  it("没写 tier 的套餐当高速", () => {
    expect(planTier(plan(undefined))).toBe("fast");
  });
});

describe("inboundsFor", () => {
  const base = { map: MAP, all: ALL };
  it("新开只给这一档的", () => {
    expect(inboundsFor({ ...base, tier: "standard" })).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
  });
  it("同档续期：保留单独推过的，再补这一档的", () => {
    expect(inboundsFor({ ...base, tier: "standard", fromTier: "standard", current: ["VLESS RELAY"] })).toEqual(["VLESS TCP REALITY", "VLESS OSK", "VLESS RELAY"]);
  });
  it("升档补上新档的", () => {
    expect(inboundsFor({ ...base, tier: "fast", fromTier: "standard", current: ["VLESS TCP REALITY", "VLESS OSK"] })).toEqual(["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX"]);
  });
  it("降档只留新档的，单独推过的也不留", () => {
    expect(inboundsFor({ ...base, tier: "standard", fromTier: "premium", current: ALL })).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
  });
  it("管理员全给", () => {
    expect(inboundsFor({ ...base, tier: "standard", isAdmin: true, current: [] })).toEqual(ALL);
  });
  it("现在勾着、Marzban 上已经删了的入站去掉", () => {
    expect(inboundsFor({ ...base, tier: "standard", current: ["VLESS GONE"] })).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
  });
});

describe("加速试用", () => {
  const on = { enabled: true, tags: null, days: 3, from: NOW - 100, until: NOW + 100, campaign: 1 };
  it("开关、起止时间", () => {
    expect(trialActive(on, NOW)).toBe(true);
    expect(trialActive({ ...on, enabled: false }, NOW)).toBe(false);
    expect(trialActive(on, NOW - 200)).toBe(false);
    expect(trialActive(on, NOW + 100)).toBe(false);
    expect(trialActive({ ...on, from: null, until: null }, NOW)).toBe(true);
  });
  it("到结束时间自动关、试用版节点什么时候停用", () => {
    expect(campaignOver(on, NOW)).toBe(false);
    expect(campaignOver(on, NOW + 100)).toBe(true);
    expect(campaignOver({ ...on, enabled: false }, NOW + 100)).toBe(false); // 已经关了不用再关
    expect(campaignOver({ ...on, until: null }, NOW + 9999)).toBe(false); // 没填结束时间一直开着
    expect(trialCopiesWanted(on, 0)).toBe(true); // 开着（含还没到开始时间）
    expect(trialCopiesWanted({ ...on, enabled: false }, 2)).toBe(true); // 关了但送出去的还没到期
    expect(trialCopiesWanted({ ...on, enabled: false }, 0)).toBe(false);
  });
  it("试用期间的流量：查哪段时间、按节点汇总", () => {
    const until = NOW + 86400;
    // 送 3 天、已经过了 2 天：查这 2 天，对比试用前 2 天
    expect(trialWindow(until, 3, NOW)).toEqual({ start: NOW - 2 * 86400, end: NOW, prevStart: NOW - 4 * 86400 });
    // 已经到期：只查到到期为止
    expect(trialWindow(until, 3, until + 999).end).toBe(until);
    expect(usageSummary([{ node_name: "tyo", used_traffic: 5 }, { node_name: "osk", used_traffic: 0 }, { node_name: "sel", used_traffic: 9 }])).toEqual({
      total: 14,
      nodes: [{ name: "sel", bytes: 9 }, { name: "tyo", bytes: 5 }],
    });
  });
  it("设置解析：天数不合理时用默认 3 天", () => {
    expect(parseTrial(null).enabled).toBe(false);
    expect(parseTrial('{"enabled":true,"days":99}')).toEqual({ enabled: true, tags: null, days: 3, from: null, until: null, campaign: 0 });
    expect(parseTrial('{"enabled":true,"days":7,"until":5,"campaign":9}')).toEqual({ enabled: true, tags: null, days: 7, from: null, until: 5, campaign: 9 });
    expect(parseTrial('{"enabled":true,"tags":["VLESS RELAY",3]}').tags).toEqual(["VLESS RELAY"]);
  });
  const t = (o: Partial<Parameters<typeof trialTags>[0]>) =>
    trialTags({
      config: { ...on, tags: ["VLESS OSK RLY"] },
      now: NOW,
      used: false,
      plan: plan("standard"),
      map: MAP,
      all: [...ALL, "VLESS OSK RLY"],
      given: ["VLESS TCP REALITY", "VLESS OSK"],
      ...o,
    });
  it("这次活动还没拿过的 Standard、高速（新开、续费都算）：送勾的中转", () => {
    expect(t({})).toEqual(["VLESS OSK RLY"]);
    expect(t({ plan: plan("fast"), given: ["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX"] })).toEqual(["VLESS OSK RLY"]);
  });
  it("这次活动已经拿过、免费套餐、极速、活动没开：不送", () => {
    expect(t({ used: true })).toEqual([]);
    expect(t({ plan: plan("standard", 0) })).toEqual([]);
    expect(t({ plan: plan("premium") })).toEqual([]);
    expect(t({ config: { ...on, tags: ["VLESS OSK RLY"], enabled: false } })).toEqual([]);
  });
  it("只送后台勾的中转节点：有试用版送试用版，还没建好的送原中转；勾了直连节点也不送；没选过什么都不送", () => {
    const all = [...ALL, "VLESS OSK RLY", "VLESS OSK RLY TRY"];
    const copies = { "VLESS OSK RLY": { tag: "VLESS OSK RLY TRY", ready: true } };
    expect(t({ all, config: { ...on, tags: ["VLESS OSK RLY"] }, copies })).toEqual(["VLESS OSK RLY TRY"]);
    expect(t({ all, config: { ...on, tags: ["VLESS OSK RLY"] } })).toEqual(["VLESS OSK RLY"]);
    expect(t({ all, config: { ...on, tags: ["VLESS LAX", "VLESS RELAY"] }, copies })).toEqual([]);
    expect(t({ all, copies, config: on })).toEqual([]);
    // 高速本来就有这个中转（单独勾给了高速）：不重复送
    expect(t({ all, plan: plan("fast"), given: ["VLESS OSK RLY"], config: { ...on, tags: ["VLESS OSK RLY"] }, copies })).toEqual([]);
  });
  it("到期去掉送的；中途升到极速的不去；推送的不碰", () => {
    const current = ["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX", "VLESS RELAY"];
    const trial = ["VLESS LAX", "VLESS RELAY"];
    expect(afterTrial({ current, trial, map: MAP, all: ALL, tier: "standard", isAdmin: false })).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
    expect(afterTrial({ current, trial, map: MAP, all: ALL, tier: "fast", isAdmin: false })).toEqual(["VLESS TCP REALITY", "VLESS OSK", "VLESS LAX"]);
    expect(afterTrial({ current, trial, map: MAP, all: ALL, tier: "premium", isAdmin: false })).toEqual(current);
    expect(afterTrial({ current, trial, map: MAP, all: ALL, tier: "standard", isAdmin: true })).toEqual(current);
  });
});

describe("推送 / 撤回", () => {
  it("推送补上，按 Marzban 顺序", () => {
    expect(applyPush(["VLESS OSK"], ["VLESS TCP REALITY"], "push", ALL)).toEqual(["VLESS TCP REALITY", "VLESS OSK"]);
  });
  it("撤回去掉；去完一个不剩就不改", () => {
    expect(applyPush(["VLESS OSK", "VLESS RELAY"], ["VLESS RELAY"], "pull", ALL)).toEqual(["VLESS OSK"]);
    expect(applyPush(["VLESS RELAY"], ["VLESS RELAY"], "pull", ALL)).toBeNull();
  });
});

describe("试用版节点", () => {
  const cfg = {
    log: { loglevel: "warning" },
    inbounds: [
      { tag: "VLESS OSK", port: 8443, protocol: "vless", streamSettings: { realitySettings: { serverNames: ["a.example.com"] } } },
      { tag: "VLESS OSK RLY", port: 8445, protocol: "vless", streamSettings: { realitySettings: { serverNames: ["a.example.com"] } } },
      { tag: "VLESS LAX", port: 31000, protocol: "vless", streamSettings: { realitySettings: { serverNames: ["b.example.com"] } } },
    ],
  };
  it("复制入站：tag 加 TRY，端口找没用的，别的照抄；已经有的不重复加", () => {
    const r = addTrialInbounds(cfg, ["VLESS OSK RLY", "NOPE"]);
    expect(r.added).toEqual([{ src: "VLESS OSK RLY", tag: "VLESS OSK RLY TRY", port: 31001 }]);
    expect(r.config.inbounds?.at(-1)).toMatchObject({ tag: "VLESS OSK RLY TRY", port: 31001, protocol: "vless", streamSettings: { realitySettings: { serverNames: ["a.example.com"] } } });
    expect(r.config.log).toEqual(cfg.log);
    expect(cfg.inbounds).toHaveLength(3);
    expect(addTrialInbounds(r.config, ["VLESS OSK RLY"]).added).toEqual([]);
  });
  it("中转的落地：同伪装网站的直连入站", () => {
    expect(relayLanding(cfg, "VLESS OSK RLY")).toBe("VLESS OSK");
    expect(relayLanding(cfg, "VLESS LAX")).toBeNull();
  });
  it("备注、能选的节点、解析", () => {
    expect(trialRemark("⚡ExampleVPN 🇯🇵 大阪极速", "ExampleVPN")).toBe("🎁试用 🇯🇵 大阪极速｜{USERNAME}");
    expect(trialRemark("🚀ExampleVPN 🇺🇸 洛杉矶｜{USERNAME}｜到期 {EXPIRE_DATE}", "ExampleVPN")).toBe("🎁试用 🇺🇸 洛杉矶｜{USERNAME}");
    expect(isRelay("VLESS OSK RLY")).toBe(true);
    expect(isTrialCopy(trialCopyTag("VLESS OSK RLY"))).toBe(true);
    expect(trialCandidates([...ALL, "VLESS OSK RLY", "VLESS OSK RLY TRY"])).toEqual(["VLESS OSK RLY"]);
    expect(parseCopies('{"A":{"tag":"A TRY","ready":true},"B":{}}')).toEqual({ A: { tag: "A TRY", ready: true } });
    expect(parseCopies("坏的")).toEqual({});
  });
});

describe("hostLabel", () => {
  it("从 Host 备注取节点名：去掉品牌、🚀、变量，只留｜前面", () => {
    expect(hostLabel([{ remark: "🚀ExampleVPN 🇯🇵 大阪｜{USERNAME}｜到期 {EXPIRE_DATE}" }], "ExampleVPN")).toBe("🇯🇵 大阪");
    expect(hostLabel([{ remark: "{USERNAME} 东京" }], "X")).toBe("东京");
  });
  it("跳过停用的 Host；都没有就 null", () => {
    expect(hostLabel([{ remark: "旧的", is_disabled: true }, { remark: "新的" }], "")).toBe("新的");
    expect(hostLabel([], "")).toBeNull();
    expect(hostLabel([{ remark: "{USERNAME}" }], "")).toBeNull();
  });
});

describe("活动编号（每次活动每人一次）", () => {
  const off = { enabled: false, tags: null, days: 3, from: null, until: null, campaign: 5 };
  const on = { ...off, enabled: true };
  it("从关到开算新活动", () => {
    expect(nextCampaign(off, { ...on }, NOW)).toBe(NOW);
  });
  it("开着只改天数：还是同一次活动", () => {
    expect(nextCampaign(on, { ...on, days: 7 }, NOW)).toBe(5);
  });
  it("开着改了起止时间：算新活动", () => {
    expect(nextCampaign(on, { ...on, until: NOW + 100 }, NOW)).toBe(NOW);
  });
  it("关掉时编号不变", () => {
    expect(nextCampaign(on, { ...off }, NOW)).toBe(5);
  });
});

describe("续费也送", () => {
  const plans = [plan("standard")].map((p) => ({ ...p, id: "s" }));
  const planner = (used: boolean, oldTrial: string[] = []) =>
    makeInboundPlanner({
      plans,
      map: async () => MAP,
      all: async () => [...ALL, "VLESS OSK RLY"],
      user: async () => ({ isAdmin: false, planId: "s", trial: oldTrial }),
      trialUsed: async () => used,
      trial: async () => ({ enabled: true, tags: ["VLESS OSK RLY"], days: 3, from: null, until: null, campaign: 2 }),
      now: NOW,
    });
  const current = { username: "u", inbounds: { vless: ["VLESS TCP REALITY", "VLESS OSK"] } };
  it("这次活动没拿过：续费时送", async () => {
    expect(await planner(false)(plans[0], current)).toMatchObject({ trial: ["VLESS OSK RLY"], trialCampaign: 2, trialUntil: NOW + 3 * 86400 });
  });
  it("这次活动拿过了：续费不送", async () => {
    expect((await planner(true)(plans[0], current))?.trial).toEqual([]);
  });
  it("上次活动送的还挂在身上：这次活动续费重新送（到期时间重算）", async () => {
    const withOld = { username: "u", inbounds: { vless: ["VLESS TCP REALITY", "VLESS OSK", "VLESS OSK RLY"] } };
    expect((await planner(false, ["VLESS OSK RLY"])(plans[0], withOld))?.trial).toEqual(["VLESS OSK RLY"]);
  });
});
