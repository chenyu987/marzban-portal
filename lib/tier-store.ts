// 分档和加速试用的 D1 读写（只在服务器端用）。纯逻辑在 lib/tiers.ts
import "server-only";
import { db } from "./env";
import { findUser, getCoreConfig, getHosts, listUsers, modifyUser, putCoreConfig, putHosts, vlessInbounds } from "./marzban";
import { site } from "../site.config";
import { canSendMail, sendMail } from "./mail";
import { trialEndingMail } from "./trial-mail";
import { parseLang } from "./i18n";
import {
  addTrialInbounds,
  afterTrial,
  isRelay,
  parseCopies,
  trialRemark,
  type TrialCopies,
  initialTierMap,
  makeInboundPlanner,
  newTags,
  parseTierMap,
  parseTags,
  parseTrial,
  campaignOver,
  trialCopiesWanted,
  planTier,
  withNewTags,
  type TierMap,
  type TrialConfig,
} from "./tiers";

const nowSec = () => Math.floor(Date.now() / 1000);

export async function getSetting(key: string): Promise<string | null> {
  const r = await db().prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setSetting(key: string, value: unknown, by: string | null) {
  await db()
    .prepare(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(key, JSON.stringify(value), nowSec(), by)
    .run();
}

// 分档表。第一次用时按 site.config 的 tierSeed 生成；Marzban 上多出来的入站登记成「只有管理员」。
// added：这次新登记的入站（后台「节点分档」页用来提示、并给管理员订阅补上）
export async function loadTierMap(all?: string[]): Promise<{ map: TierMap; all: string[]; added: string[] }> {
  const tags = all ?? (await vlessInbounds());
  const saved = parseTierMap(await getSetting("inbound_tiers"));
  if (saved === null) {
    const map = initialTierMap(tags, site.tierSeed);
    await setSetting("inbound_tiers", map, "初始化");
    return { map, all: tags, added: [] };
  }
  const added = newTags(saved, tags);
  if (!added.length) return { map: saved, all: tags, added };
  const map = withNewTags(saved, tags);
  await setSetting("inbound_tiers", map, "发现新入站");
  // Marzban 会把新入站默认给所有已有用户（它记的是每个用户「不能用」哪些入站），要从客人身上去掉：
  // 记进待处理，定时任务和「分档」页的按钮分批去掉（processPendingExclude）
  await addPendingExclude(added);
  return { map, all: tags, added };
}

// ---- 新节点从老客人身上去掉 ----
// Marzban 0.8.4 给用户存的是「排除的入站」，新加的入站不在任何人的排除名单里，所以一加上所有已有用户都能用。
// 我们要新节点默认只有管理员能用，就得把它从每个非管理员订阅上去掉。待处理的入站 tag 存在 settings 的 pending_exclude

export async function pendingExclude(): Promise<string[]> {
  return parseTags(await getSetting("pending_exclude"));
}

async function addPendingExclude(tags: string[]) {
  const cur = await pendingExclude();
  await setSetting("pending_exclude", [...new Set([...cur, ...tags])], "发现新入站");
}

// 处理一批（一次最多 limit 个订阅，Worker 一次请求能发的子请求有限）。返回这批改了谁、还剩几个、失败的。
// 都处理完（没有非管理员订阅还挂着这些入站）就清掉待处理。撤掉后一个节点都不剩的订阅不改（不会发生：新节点之外他还有原来的）
export async function processPendingExclude(limit = 40): Promise<{ tags: string[]; done: string[]; failed: string[]; remaining: number }> {
  const tags = await pendingExclude();
  if (!tags.length) return { tags, done: [], failed: [], remaining: 0 };
  const admins = new Set(
    (await db().prepare("SELECT marzban_username FROM marzban_users WHERE is_admin = 1").all<{ marzban_username: string }>()).results.map((r) => r.marzban_username),
  );
  // 正在试用的订阅：试用送给他的节点（比如刚建好的试用版）不去掉
  const trialOf = new Map(
    (await db().prepare("SELECT marzban_username, trial_inbounds FROM marzban_users WHERE trial_until IS NOT NULL").all<{ marzban_username: string; trial_inbounds: string | null }>()).results.map(
      (r) => [r.marzban_username, parseTags(r.trial_inbounds)],
    ),
  );
  const drop = (u: { username: string }) => tags.filter((g) => !(trialOf.get(u.username) ?? []).includes(g));
  const { users } = await listUsers({ offset: 0, limit: 10000 });
  const todo = users.filter((u) => !admins.has(u.username) && (u.inbounds?.vless ?? []).some((g) => drop(u).includes(g)));
  const done: string[] = [];
  const failed: string[] = [];
  for (const u of todo.slice(0, limit)) {
    const next = (u.inbounds?.vless ?? []).filter((g) => !drop(u).includes(g));
    if (!next.length) {
      failed.push(`${u.username}（去掉后一个节点都不剩，没改）`);
      continue;
    }
    try {
      await modifyUser(u.username, { inbounds: { vless: next } });
      done.push(u.username);
    } catch (e) {
      console.error(`tiers: 从 ${u.username} 去掉新节点失败，下一轮再试`, e);
      failed.push(u.username);
    }
  }
  const remaining = todo.length - done.length;
  // 剩下的只有「去掉后不剩节点」这种改不了的，也算处理完，免得一直卡着
  const stuck = todo.filter((u) => (u.inbounds?.vless ?? []).every((g) => drop(u).includes(g))).length;
  if (remaining - stuck <= 0) {
    // 处理期间又发现了别的新入站的话留着
    const now = await pendingExclude();
    await setSetting("pending_exclude", now.filter((g) => !tags.includes(g)), "新节点已从客人身上去掉");
  }
  return { tags, done, failed, remaining: Math.max(0, remaining - stuck) };
}

export async function trialConfig(): Promise<TrialConfig> {
  return parseTrial(await getSetting("accel_trial"));
}

// ---- 试用版节点（中转节点的复制品，见 lib/tiers.ts「试用版节点」）----
// 建好的存在 settings 的 trial_copies：原节点 → { 试用版 tag, Host 启用了没有 }

export async function trialCopies(): Promise<TrialCopies> {
  return parseCopies(await getSetting("trial_copies"));
}

// 给这些中转节点建试用版（已经有的跳过，不是中转的跳过）：
//   1. 核心配置里复制入站（改 tag 和端口）→ 保存，面板和节点的 Xray 重启一次
//   2. Host 照抄原节点的、备注改成「🎁试用 …」，先全部停用
//   3. 登记进分档表（只有管理员）并记进待处理：定时任务把它从老客人身上去掉（Marzban 会把新入站给所有人），
//      去完了 activateTrialCopies 再启用 Host
// 返回这次新建的试用版 tag
export async function ensureTrialCopies(srcs: string[], by: string): Promise<string[]> {
  const relays = srcs.filter(isRelay);
  const copies = await trialCopies();
  const all = await vlessInbounds();
  const todo = relays.filter((src) => all.includes(src) && !(copies[src] && all.includes(copies[src].tag)));
  if (!todo.length) return [];
  const { config, added } = addTrialInbounds(await getCoreConfig(), todo);
  if (added.length) await putCoreConfig(config);
  // 配置里已经有、但 trial_copies 里没记的（上次建到一半）也算上
  const made = todo.map((src) => ({ src, tag: added.find((a) => a.src === src)?.tag ?? `${src} TRY` }));
  const hosts = await getHosts();
  const brand = site.brand;
  const patch: Record<string, (typeof hosts)[string]> = {};
  for (const { src, tag } of made) {
    patch[tag] = (hosts[src] ?? []).map((h) => ({ ...h, remark: trialRemark(h.remark, brand), is_disabled: true }));
  }
  await putHosts(patch);
  const next = { ...copies };
  for (const { src, tag } of made) next[src] = { tag, ready: false };
  await setSetting("trial_copies", next, by);
  // 登记成只有管理员、记进待处理（从老客人身上去掉）
  await loadTierMap();
  return made.map((m) => m.tag);
}

// 正在试用的订阅有几个
export async function onTrialCount(): Promise<number> {
  return (await db().prepare("SELECT COUNT(*) AS n FROM marzban_users WHERE trial_until IS NOT NULL").first<{ n: number }>())?.n ?? 0;
}

// 试用版的 Host 什么时候启用：活动开着或还有人在试用（trialCopiesWanted），并且它已经不在待处理里（老客人身上都去掉了）。
// 照原节点：原节点哪条 Host 启用，试用版就启用哪条。活动结束后被 retireTrialCopies 停用的，下次开始活动也从这里重新启用。
// 定时任务和「分档」页打开时调。返回这次启用的试用版 tag
export async function activateTrialCopies(): Promise<string[]> {
  const copies = await trialCopies();
  const waiting = Object.entries(copies).filter(([, c]) => !c.ready);
  if (!waiting.length) return [];
  if (!trialCopiesWanted(await trialConfig(), await onTrialCount())) return [];
  const pending = await pendingExclude();
  const ok = waiting.filter(([, c]) => !pending.includes(c.tag));
  if (!ok.length) return [];
  const hosts = await getHosts();
  const patch: Record<string, (typeof hosts)[string]> = {};
  for (const [src, c] of ok) {
    const from = hosts[src] ?? [];
    const mine = hosts[c.tag] ?? [];
    patch[c.tag] = mine.map((h, i) => ({ ...h, is_disabled: from[i]?.is_disabled ?? false }));
  }
  await putHosts(patch);
  const next = { ...copies };
  for (const [src, c] of ok) next[src] = { ...c, ready: true };
  await setSetting("trial_copies", next, "试用版已启用");
  return ok.map(([, c]) => c.tag);
}

// 活动到了结束时间还开着：自动关掉（和点「结束活动」一样：不再送，已送的照常到期），记一条操作日志。定时任务调
export async function endTrialCampaign(now: number): Promise<boolean> {
  const c = await trialConfig();
  if (!campaignOver(c, now)) return false;
  await setSetting("accel_trial", { ...c, enabled: false }, "定时任务");
  await db()
    .prepare("INSERT INTO admin_logs (admin_id, admin_email, action, target, detail, ip, created_at) VALUES (NULL, '定时任务', 'trial.auto_stop', '加速试用', ?, 'cron', ?)")
    .bind("到了活动结束时间，自动结束（已送的照常到期，都到期后试用版节点自动停用）", now)
    .run();
  return true;
}

// 活动关着、也没人在试用了：把启用着的试用版 Host 停用（客户端里不再显示「🎁试用」，管理员订阅也一样），记成没启用。
// 入站不删（删要改核心配置、Xray 重启一次），下次开始活动 activateTrialCopies 直接重新启用。定时任务调，返回这次停用的试用版 tag
export async function retireTrialCopies(): Promise<string[]> {
  const copies = await trialCopies();
  const live = Object.entries(copies).filter(([, c]) => c.ready);
  if (!live.length) return [];
  if (trialCopiesWanted(await trialConfig(), await onTrialCount())) return [];
  const hosts = await getHosts();
  const patch: Record<string, (typeof hosts)[string]> = {};
  for (const [, c] of live) patch[c.tag] = (hosts[c.tag] ?? []).map((h) => ({ ...h, is_disabled: true }));
  await putHosts(patch);
  const next = { ...copies };
  for (const [src, c] of live) next[src] = { ...c, ready: false };
  await setSetting("trial_copies", next, "活动结束，试用版已停用");
  return live.map(([, c]) => c.tag);
}

// 这个客人这次活动拿过加速试用没有（每次活动每人一次）
export async function trialUsed(customerId: number, campaign: number): Promise<boolean> {
  const r = await db().prepare("SELECT trial_campaign FROM customers WHERE id = ?").bind(customerId).first<{ trial_campaign: number | null }>();
  return r?.trial_campaign === campaign;
}

export async function subInfo(username: string): Promise<{ isAdmin: boolean; planId: string | null; trial: string[] }> {
  const r = await db()
    .prepare("SELECT plan_id, is_admin, trial_inbounds FROM marzban_users WHERE marzban_username = ?")
    .bind(username)
    .first<{ plan_id: string | null; is_admin: number; trial_inbounds: string | null }>();
  return { isAdmin: r?.is_admin === 1, planId: r?.plan_id ?? null, trial: parseTags(r?.trial_inbounds) };
}

// 开通 / 续期 / 升级时给 lib/provision.ts 用的入站计算。customerId 用来判断这次活动拿没拿过试用（null：后台开的，不送）
export function inboundPlanner(customerId: number | null, now = nowSec()) {
  let cache: Promise<{ map: TierMap; all: string[] }> | null = null;
  const load = () => (cache ??= loadTierMap());
  return makeInboundPlanner({
    plans: site.plans,
    map: async () => (await load()).map,
    all: async () => (await load()).all,
    user: subInfo,
    trialUsed: async (campaign) => customerId === null || (await trialUsed(customerId, campaign)),
    trial: trialConfig,
    copies: trialCopies,
    now,
  });
}

// 开通成功后记下送的试用（到期由定时任务去掉，前一天发邮件提醒），并记下这个客人这次活动拿过了。
// 用户可能还没有 marzban_users 这一行（新开的，订单触发器之后才写）
export async function recordTrial(customerId: number, username: string, trial: { tags: string[]; until: number; campaign: number } | undefined) {
  if (!trial?.tags.length) return;
  await db().batch([
    db()
      .prepare(
        `INSERT INTO marzban_users (marzban_username, trial_inbounds, trial_until, trial_notified) VALUES (?1, ?2, ?3, 0)
         ON CONFLICT (marzban_username) DO UPDATE SET trial_inbounds = excluded.trial_inbounds, trial_until = excluded.trial_until, trial_notified = 0`,
      )
      .bind(username, JSON.stringify(trial.tags), trial.until),
    db().prepare("UPDATE customers SET trial_campaign = ? WHERE id = ?").bind(trial.campaign, customerId),
  ]);
}

// 后台改套餐、收回升级单时该勾的入站（不送试用）。按 lib/tiers.ts 的规则：升档补上、降档只留新档的。不分档时 undefined
export async function planChangeInbounds(user: { username: string; inbounds?: Record<string, string[]> }, plan: import("../site.config.example").Plan) {
  return (await inboundPlanner(null)(plan, user))?.vless;
}

// 加速试用到期：去掉送的入站（他现在的档位本来就有的、管理员订阅不去），再清空记录。
// 每 5 分钟的定时任务调（app/api/cron/nodes）。一次最多处理 20 个，剩下的下一轮再做。
// 改 Marzban 失败的留着下一轮重试；Marzban 上已经没有这个用户的直接清掉记录
export async function expireTrials(now: number): Promise<{ done: string[]; failed: string[] }> {
  const { results } = await db()
    .prepare(
      `SELECT marzban_username, plan_id, is_admin, trial_inbounds FROM marzban_users
       WHERE trial_until IS NOT NULL AND trial_until <= ? ORDER BY trial_until LIMIT 20`,
    )
    .bind(now)
    .all<{ marzban_username: string; plan_id: string | null; is_admin: number; trial_inbounds: string | null }>();
  const done: string[] = [];
  const failed: string[] = [];
  if (!results.length) return { done, failed };
  const clear = (u: string) =>
    db().prepare("UPDATE marzban_users SET trial_inbounds = NULL, trial_until = NULL WHERE marzban_username = ?").bind(u).run();
  let tiers: { map: TierMap; all: string[] };
  try {
    tiers = await loadTierMap();
  } catch (e) {
    console.error("trial: 查 Marzban 入站失败，下一轮再去掉试用", e);
    return { done, failed: results.map((r) => r.marzban_username) };
  }
  for (const r of results) {
    const u = r.marzban_username;
    try {
      const user = await findUser(u);
      if (!user) {
        await clear(u);
        done.push(u);
        continue;
      }
      const current = user.inbounds?.vless ?? [];
      const plan = r.plan_id ? site.plans.find((p) => p.id === r.plan_id) : undefined;
      const next = afterTrial({ current, trial: parseTags(r.trial_inbounds), map: tiers.map, all: tiers.all, tier: planTier(plan), isAdmin: r.is_admin === 1 });
      // 一个不剩时不改（客人会连不上），只清记录，交给管理员看
      if (next.length && next.length !== current.length) await modifyUser(u, { inbounds: { vless: next } });
      await clear(u);
      done.push(u);
    } catch (e) {
      console.error(`trial: 去掉 ${u} 的加速试用失败，下一轮再试`, e);
      failed.push(u);
    }
  }
  return { done, failed };
}

// 管理员订阅缺了哪个入站就补上（新加的节点也自动给）。打开「节点分档」页时调，管理员订阅就一两个，每次都查一遍。
// 返回补过的订阅名；失败的只打日志，下次打开页面再补
export async function syncAdmins(all: string[]): Promise<string[]> {
  const { results } = await db().prepare("SELECT marzban_username FROM marzban_users WHERE is_admin = 1").all<{ marzban_username: string }>();
  const done: string[] = [];
  for (const { marzban_username: u } of results) {
    try {
      const user = await findUser(u);
      if (!user) continue;
      const have = user.inbounds?.vless ?? [];
      if (all.every((t) => have.includes(t))) continue;
      await modifyUser(u, { inbounds: { vless: [...all] } });
      done.push(u);
    } catch (e) {
      console.error(`tiers: 给管理员订阅 ${u} 补节点失败`, e);
    }
  }
  return done;
}

// 加速试用到期前一天发邮件提醒（每个试用只发一次，记在 marzban_users.trial_notified）。每 5 分钟的定时任务调，一次最多 20 封。
// 订阅没绑客人的不发；没配发信就什么都不做（也不记成发过，配好后还能补发）
export async function notifyTrials(now: number): Promise<{ sent: string[] }> {
  const sent: string[] = [];
  if (!canSendMail()) return { sent };
  const { results } = await db()
    .prepare(
      `SELECT m.marzban_username, m.trial_inbounds, m.trial_until, c.email, c.lang, s.code
       FROM marzban_users m
       JOIN subscriptions s ON s.marzban_username = m.marzban_username
       JOIN customers c ON c.id = s.customer_id
       WHERE m.trial_until IS NOT NULL AND m.trial_notified = 0 AND m.trial_until > ?1 AND m.trial_until <= ?1 + 86400
         AND c.deleted_at IS NULL
       ORDER BY m.trial_until LIMIT 20`,
    )
    .bind(now)
    .all<{ marzban_username: string; trial_inbounds: string | null; trial_until: number; email: string; lang: string | null; code: string | null }>();
  for (const r of results) {
    const mail = trialEndingMail(parseLang(r.lang), { code: r.code, username: r.marzban_username, until: r.trial_until, nodes: parseTags(r.trial_inbounds).length });
    try {
      if (await sendMail(r.email, mail.subject, mail.text)) sent.push(r.marzban_username);
      else console.error(`trial: 到期提醒没发出去 ${r.marzban_username}`);
    } catch (e) {
      console.error(`trial: 到期提醒出错 ${r.marzban_username}`, e);
    }
    // 发不出去也记成发过，免得每 5 分钟重试刷屏；日志里有记录
    await db().prepare("UPDATE marzban_users SET trial_notified = 1 WHERE marzban_username = ?").bind(r.marzban_username).run();
  }
  return { sent };
}
