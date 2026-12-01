// 订阅分档：每个套餐属于一档（Standard / 高速 / 极速），每一档能用哪些 VLESS 入站由管理员在后台「节点分档」页勾选，
// 存在 D1 的 settings 表（key = inbound_tiers）。管理员订阅（marzban_users.is_admin）勾全部入站。
// 另外有一个「加速试用」活动（key = accel_trial）：活动期间客人付费开通 / 续费 Standard / 高速时，
// 额外送几天后台勾选的微林中转节点，到时间由定时任务去掉。送的是中转的「试用版」（单独的入站和 Host，
// 名字不一样，见下面「试用版节点」），极速客人看到的节点名字不受影响。直连节点（比如洛杉矶）不参加试用
// 这里只放纯函数和不依赖运行环境的逻辑，网页（lib/orders.ts）和命令行脚本（scripts/admin.mjs）共用，
// 读写 D1、查 Marzban 由调用方传进来。命令行用 node 直接跑这个文件，不要引入运行时依赖
import type { Plan, TierId } from "../site.config.example";

export type { TierId };
export const TIERS: TierId[] = ["standard", "fast", "premium"];
// 从低到高，判断续期时是升档还是降档。admin 最高
const RANK: Record<TierId | "admin", number> = { standard: 1, fast: 2, premium: 3, admin: 4 };

// 一个入站在每一档勾没勾。表里有这个入站但都没勾 = 只有管理员能用；表里没有的也当只有管理员
export type TierFlags = Record<TierId, boolean>;
export type TierMap = Record<string, TierFlags>;

export const tierRank = (t: TierId | "admin") => RANK[t];

// 套餐的档位。没写 tier 的套餐当高速（和以前「Pro」一样能用直连节点和洛杉矶）
export function planTier(plan: Plan | undefined): TierId {
  return plan?.tier ?? "fast";
}

// 站点有没有开分档：有任何一个套餐写了 tier 就算开了。没开时和以前一样：新开让 Marzban 全勾，续期不动入站
export function tiersEnabled(plans: Plan[]): boolean {
  return plans.some((p) => p.tier);
}

// 这一档能用的入站（按 Marzban 上现有的顺序）。all 是 Marzban 上现在全部 VLESS 入站。
// 表里查不到的入站一律不给（只有管理员），免得把试验中的节点误发给客人
export function tierTags(map: TierMap, tier: TierId | "admin", all: string[]): string[] {
  if (tier === "admin") return [...all];
  return all.filter((t) => map[t]?.[tier] === true);
}

// 解析存在 D1 里的 JSON。坏了就当空表（全部只有管理员），不抛错：宁可客人少几个节点，也不能多给
export function parseTierMap(raw: string | null | undefined): TierMap | null {
  if (raw == null) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: TierMap = {};
    for (const [tag, f] of Object.entries(v as Record<string, unknown>)) {
      const o = (f ?? {}) as Record<string, unknown>;
      out[tag] = { standard: o.standard === true, fast: o.fast === true, premium: o.premium === true };
    }
    return out;
  } catch {
    return {};
  }
}

// 第一次用（D1 里还没有 inbound_tiers）时按以前的规则生成：
// 每个 VLESS 入站三档都勾，seed 里写了的按 seed（比如洛杉矶只给高速、极速），和上线前的行为一样
export function initialTierMap(all: string[], seed: Record<string, TierId[]> | undefined): TierMap {
  const out: TierMap = {};
  for (const tag of all) {
    const only = seed?.[tag];
    out[tag] = { standard: only ? only.includes("standard") : true, fast: only ? only.includes("fast") : true, premium: only ? only.includes("premium") : true };
  }
  return out;
}

// Marzban 上有、表里还没有的入站（新加的节点）。登记成都不勾 = 只有管理员
export function newTags(map: TierMap, all: string[]): string[] {
  return all.filter((t) => !(t in map));
}
export function withNewTags(map: TierMap, all: string[]): TierMap {
  const out = { ...map };
  for (const t of newTags(map, all)) out[t] = { standard: false, fast: false, premium: false };
  return out;
}

const uniq = (list: string[]) => [...new Set(list)];
// 按 Marzban 上的顺序排好，去掉 Marzban 上已经没有的
const ordered = (tags: string[], all: string[]) => all.filter((t) => tags.includes(t));

// 开户、续期、改套餐时该勾哪些入站（细节见 docs/subscription-tiers.md）：
//   新开：这一档的入站
//   续期（同档）、升档：保留现在已有的，再补上这一档的
//   降档：只留新档的（管理员单独推给他的也不留）
//   管理员订阅：全部
// current 是续期前 Marzban 上勾着的 VLESS 入站，新开时 null。fromTier 是续期前的档位（不知道时 null，当同档）
export function inboundsFor(p: {
  map: TierMap;
  all: string[];
  tier: TierId;
  isAdmin?: boolean;
  current?: string[] | null;
  fromTier?: TierId | null;
}): string[] {
  if (p.isAdmin) return [...p.all];
  const base = tierTags(p.map, p.tier, p.all);
  if (!p.current) return base;
  const down = p.fromTier != null && tierRank(p.fromTier) > tierRank(p.tier);
  if (down) return base;
  return ordered(uniq([...p.current, ...base]), p.all);
}

// ---- 加速试用 ----

export type TrialConfig = {
  enabled: boolean;
  // 这次活动送哪些中转节点（原节点的入站 tag）。null = 没选过（以前保存的设置），什么都不送
  tags: string[] | null;
  days: number; // 送几天
  from: number | null; // 活动开始（unix 秒），null 表示马上
  until: number | null; // 活动结束（unix 秒），到时间自动不再送；null 表示一直开着直到手动关
  // 这是第几次活动（打开活动或改了活动时间时的 unix 秒）。每个客人每次活动只送一次，记在 customers.trial_campaign
  campaign: number;
};
export const TRIAL_OFF: TrialConfig = { enabled: false, tags: null, days: 3, from: null, until: null, campaign: 0 };

// 保存设置时算活动编号：从关到开、或者开着改了起止时间，算一次新活动（客人可以再拿一次）；别的情况沿用原来的
export function nextCampaign(before: TrialConfig, next: Pick<TrialConfig, "enabled" | "from" | "until"> & Partial<TrialConfig>, now: number): number {
  if (!next.enabled) return before.campaign;
  if (!before.enabled || before.from !== next.from || before.until !== next.until || !before.campaign) return now;
  return before.campaign;
}

export function parseTrial(raw: string | null | undefined): TrialConfig {
  if (!raw) return TRIAL_OFF;
  try {
    const v = JSON.parse(raw) as Partial<TrialConfig>;
    const days = Number.isInteger(v.days) && (v.days as number) >= 1 && (v.days as number) <= 30 ? (v.days as number) : TRIAL_OFF.days;
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    const tags = Array.isArray(v.tags) ? v.tags.filter((x): x is string => typeof x === "string") : null;
    return { enabled: v.enabled === true, tags, days, from: num(v.from), until: num(v.until), campaign: num(v.campaign) ?? 0 };
  } catch {
    return TRIAL_OFF;
  }
}

// 活动现在是不是开着：开关打开，并且在起止时间里
export function trialActive(c: TrialConfig, now: number): boolean {
  if (!c.enabled) return false;
  if (c.from != null && now < c.from) return false;
  if (c.until != null && now >= c.until) return false;
  return true;
}

// 活动到了结束时间：开关还开着就该自动关掉（定时任务做，lib/tier-store.ts 的 endTrialCampaign）
export function campaignOver(c: TrialConfig, now: number): boolean {
  return c.enabled && c.until != null && now >= c.until;
}

// 试用版节点的 Host 该不该开着：活动开着（还没到开始时间也算，先准备好），或者还有订阅在试用（送出去的要用到期）。
// 都不是就停用，客户端里（包括管理员订阅）不再显示「🎁试用」；下次开始活动再自动启用
export function trialCopiesWanted(c: TrialConfig, onTrial: number): boolean {
  return c.enabled || onTrial > 0;
}

// 这次开通 / 续费送不送试用、送哪些入站：活动开着、这个客人这次活动还没拿过、是付费的标准或高速套餐。
// 送后台勾的中转节点里他本来没有的（只认中转，勾了别的也不送）；有试用版的送试用版，试用版还没建好的送原节点。
// given：他这次本来就会有的入站（不算以前试用送的）；copies：已经建好的试用版（原节点 → 试用版）
export function trialTags(p: {
  config: TrialConfig;
  now: number;
  used: boolean;
  plan: Plan;
  map: TierMap;
  all: string[];
  given: string[];
  copies?: TrialCopies;
}): string[] {
  if (p.used || p.plan.price <= 0 || p.plan.codeOnly || planTier(p.plan) === "premium") return [];
  if (!trialActive(p.config, p.now)) return [];
  const picked = p.all.filter((t) => (p.config.tags ?? []).includes(t) && isRelay(t));
  const out: string[] = [];
  for (const t of picked) {
    if (p.given.includes(t)) continue;
    const copy = p.copies?.[t]?.tag;
    out.push(copy && p.all.includes(copy) ? copy : t);
  }
  return uniq(out);
}

// ---- 试用版节点 ----
// 中转节点（tag 以 RLY 结尾，比如 VLESS OSK RLY）的入站在节点上不跑，只决定订阅里谁有：客人连的是微林入口，
// 流量转到节点的原入站（同一套密钥）。所以给它复制一个入站（tag 加 TRY，端口换一个不用的），Host 也照抄、只改备注，
// 客人就能用同一条中转，但客户端里显示的是试用版的名字。直连节点（比如洛杉矶）的入站在节点上真的在跑，复制了节点不跑，
// 做不了试用版，所以加速试用只送中转。
// 要连得上，客人还得有中转落到的那个原入站（同伪装网站的直连入站），后台页面上会提示哪一档没有
export const TRIAL_SUFFIX = " TRY";
export const isTrialCopy = (tag: string) => tag.endsWith(TRIAL_SUFFIX);
export const isRelay = (tag: string) => / RLY$/.test(tag);
export const trialCopyTag = (tag: string) => `${tag}${TRIAL_SUFFIX}`;
// 原节点 → 试用版。ready：Host 已经启用（建好后先停用，等新入站从老客人身上去掉了再启用）
export type TrialCopies = Record<string, { tag: string; ready: boolean }>;

export function parseCopies(raw: string | null | undefined): TrialCopies {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, { tag?: unknown; ready?: unknown }>;
    const out: TrialCopies = {};
    for (const [src, c] of Object.entries(v ?? {})) if (typeof c?.tag === "string") out[src] = { tag: c.tag, ready: c.ready === true };
    return out;
  } catch {
    return {};
  }
}

// 加速试用能选的节点：微林中转（去掉试用版本身）
export function trialCandidates(all: string[]): string[] {
  return all.filter((t) => isRelay(t) && !isTrialCopy(t));
}

// 试用版 Host 的备注：原备注「｜」前面那段去掉品牌、🚀⚡ 和变量，前面加「🎁试用」，后面留 {USERNAME}
// 「⚡ExampleVPN 🇯🇵 大阪极速」→「🎁试用 🇯🇵 大阪极速｜{USERNAME}」
export function trialRemark(remark: string, brand: string): string {
  let s = remark.split(/[｜|]/)[0].replace(/\{[A-Z_]+\}/g, "").replace(/[🚀⚡]/gu, "");
  if (brand) s = s.split(brand).join("");
  s = s.replace(/\s+/g, " ").trim();
  return `🎁试用${s ? ` ${s}` : ""}｜{USERNAME}`;
}

// Xray 配置里的入站（只用到这几项，别的原样复制）
type XrayInbound = { tag?: string; port?: number | string; protocol?: string; streamSettings?: { realitySettings?: { serverNames?: string[] } } } & Record<string, unknown>;

// 在 Xray 核心配置里给这些节点各复制一个试用版入站（已经有的跳过）。返回新的配置和这次加了哪些；一个都没加时 config 原样返回。
// 端口：从 start 往上找第一个没被任何入站占用的
export function addTrialInbounds(config: { inbounds?: XrayInbound[] } & Record<string, unknown>, srcs: string[], start = 31000) {
  const inbounds = [...(config.inbounds ?? [])];
  const used = new Set(inbounds.map((i) => Number(i.port)).filter((n) => Number.isFinite(n)));
  const added: { src: string; tag: string; port: number }[] = [];
  let port = start;
  for (const src of srcs) {
    const tag = trialCopyTag(src);
    if (inbounds.some((i) => i.tag === tag)) continue;
    const from = inbounds.find((i) => i.tag === src);
    if (!from) continue;
    while (used.has(port)) port++;
    used.add(port);
    inbounds.push({ ...structuredClone(from), tag, port });
    added.push({ src, tag, port });
  }
  return { config: added.length ? { ...config, inbounds } : config, added };
}

// 中转落到哪个原入站：伪装网站（serverNames 第一个）一样、不是中转也不是试用版的那个
export function relayLanding(config: { inbounds?: XrayInbound[] }, relay: string): string | null {
  const sni = (tag: string) => config.inbounds?.find((i) => i.tag === tag)?.streamSettings?.realitySettings?.serverNames?.[0];
  const want = sni(relay);
  if (!want) return null;
  const hit = config.inbounds?.find((i) => i.tag && i.tag !== relay && !isRelay(i.tag) && !isTrialCopy(i.tag) && i.streamSettings?.realitySettings?.serverNames?.[0] === want);
  return hit?.tag ?? null;
}

// 试用到期时：去掉试用送的、但他现在的档位不该有的入站（中途升到极速的就不去掉）
export function afterTrial(p: { current: string[]; trial: string[]; map: TierMap; all: string[]; tier: TierId; isAdmin: boolean }): string[] {
  if (p.isAdmin) return p.current;
  const keep = tierTags(p.map, p.tier, p.all);
  return p.current.filter((t) => !p.trial.includes(t) || keep.includes(t));
}

export function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// 试用期间的流量要查哪段时间：开始 = 到期 - 送的天数（没单独记开始时间，活动中途改了天数会有偏差），到现在为止；
// 再拿试用前同样长的一段对比。Marzban 只按节点服务器记流量，中转落地的服务器上直连和中转混在一起
export function trialWindow(until: number, days: number, now: number): { start: number; end: number; prevStart: number } {
  const start = until - days * 86400;
  const end = Math.max(start, Math.min(now, until));
  return { start, end, prevStart: start - (end - start) };
}

// 按节点的用量：去掉 0，从多到少，加上合计
export function usageSummary(usages: { node_name: string; used_traffic: number }[]): { total: number; nodes: { name: string; bytes: number }[] } {
  const nodes = usages.filter((u) => u.used_traffic > 0).map((u) => ({ name: u.node_name, bytes: u.used_traffic })).sort((a, b) => b.bytes - a.bytes);
  return { total: nodes.reduce((s, n) => s + n.bytes, 0), nodes };
}

// ---- 推送 / 撤回 ----
// 给一个订阅加上（push）或去掉（pull）这些入站，返回改完的完整列表。去掉后一个都不剩就不改（返回 null），免得客人连不上
export function applyPush(current: string[], tags: string[], mode: "push" | "pull", all: string[]): string[] | null {
  const next = mode === "push" ? ordered(uniq([...current, ...tags]), all) : current.filter((t) => !tags.includes(t));
  if (!next.length) return null;
  return next;
}

// ---- 开通时用的 ----
// 开户、续期、升级时算入站要用到的东西，由调用方从 D1 和 Marzban 查好传进来（网页和命令行各自实现）
export type TierLoaders = {
  plans: Plan[];
  map: () => Promise<TierMap>; // 已经补上新入站的分档表
  all: () => Promise<string[]>; // Marzban 上全部 VLESS 入站
  // trial：这个订阅身上现在还挂着的试用节点（续费时不当成他本来就有的，可以重新送）
  user: (username: string) => Promise<{ isAdmin: boolean; planId: string | null; trial?: string[] }>;
  trialUsed: (campaign: number) => Promise<boolean>; // 这个客人这次活动已经拿过试用了（后台开的订阅没有客人，当成拿过）
  trial: () => Promise<TrialConfig>;
  copies?: () => Promise<TrialCopies>; // 建好的试用版节点（没有就送原节点）
  now: number;
};

// trialUntil：送的试用到什么时候（没送是 null）；trialCampaign：哪次活动送的
export type InboundPlan = { vless: string[]; trial: string[]; trialUntil: number | null; trialCampaign?: number };

// 算出这次该勾的入站和送的试用入站。分档没开时返回 undefined（和以前一样不管入站）
export function makeInboundPlanner(L: TierLoaders) {
  return async (plan: Plan, current: { username: string; inbounds?: Record<string, string[]> } | null): Promise<InboundPlan | undefined> => {
    if (!tiersEnabled(L.plans)) return undefined;
    const [map, all] = await Promise.all([L.map(), L.all()]);
    const info: { isAdmin: boolean; planId: string | null; trial?: string[] } = current ? await L.user(current.username) : { isAdmin: false, planId: null };
    const from = info.planId ? L.plans.find((p) => p.id === info.planId) : undefined;
    const vless = inboundsFor({
      map,
      all,
      tier: planTier(plan),
      isAdmin: info.isAdmin,
      current: current ? (current.inbounds?.vless ?? []) : null,
      fromTier: from ? planTier(from) : null,
    });
    let trial: string[] = [];
    let trialUntil: number | null = null;
    let trialCampaign: number | undefined;
    if (!info.isAdmin) {
      const config = await L.trial();
      if (trialActive(config, L.now)) {
        const old = info.trial ?? [];
        trial = trialTags({
          config,
          now: L.now,
          used: await L.trialUsed(config.campaign),
          plan,
          map,
          all,
          given: vless.filter((g) => !old.includes(g)),
          copies: L.copies ? await L.copies() : undefined,
        });
      }
      if (trial.length) {
        trialUntil = L.now + config.days * 86400;
        trialCampaign = config.campaign;
      }
    }
    const out = ordered(uniq([...vless, ...trial]), all);
    if (!out.length) throw new Error(`套餐 ${plan.id} 一个 VLESS 入站都分不到，去后台「节点分档」页给这一档勾上节点`);
    return { vless: out, trial, trialUntil, trialCampaign };
  };
}

// ---- 后台显示用 ----
// 入站在后台叫什么：取它下面第一条启用的 Host 备注（客人在客户端里看到的节点名），去掉品牌名、🚀 和 {USERNAME} 这类变量，
// 只留「｜」前面那段，比如「🚀ExampleVPN 🇯🇵 大阪｜{USERNAME}｜到期 {EXPIRE_DATE}」→「🇯🇵 大阪」。取不到返回 null（页面上就显示 tag）
export function hostLabel(hosts: { remark: string; is_disabled?: boolean }[] | undefined, brand: string): string | null {
  const h = hosts?.find((x) => !x.is_disabled) ?? hosts?.[0];
  if (!h?.remark) return null;
  let s = h.remark.split(/[｜|]/)[0].replace(/\{[A-Z_]+\}/g, "").replace(/🚀/g, "");
  if (brand) s = s.split(brand).join("");
  s = s.replace(/\s+/g, " ").trim();
  return s || null;
}
