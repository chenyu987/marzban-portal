"use server";

// 后台「节点分档」页的 Server Actions：勾选表、加速试用活动、推送 / 撤回节点、订阅的管理员开关。
// 每个都先过 requireAdmin()，改了东西就记操作日志
import { revalidatePath } from "next/cache";
import { db, nowSec } from "@/lib/env";
import { logAdmin, requireAdmin } from "@/lib/admin";
import { findUser, listUsers, modifyUser, type MarzbanUser } from "@/lib/marzban";
import { ensureTrialCopies, expireTrials, loadTierMap, processPendingExclude, setSetting, trialConfig } from "@/lib/tier-store";
import { applyPush, nextCampaign, planTier, tierTags, TIERS, trialCandidates, type TierFlags, type TierId, type TierMap } from "@/lib/tiers";
import { site } from "@/site.config";
import { getT } from "@/lib/lang";
import { tierName } from "@/lib/plan-text";
import type { FormState } from "../actions";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// 一次最多改这么多个订阅（Cloudflare Worker 一次请求能发的子请求有限），剩下的再点一次
const BATCH = 40;

// ---- 勾选表 ----

export async function adminSaveTiers(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { t, lang } = await getT();
  let next: TierMap;
  try {
    const raw = JSON.parse(String(form.get("map") ?? "{}")) as Record<string, Partial<TierFlags>>;
    next = {};
    for (const [tag, f] of Object.entries(raw)) next[tag] = { standard: f.standard === true, fast: f.fast === true, premium: f.premium === true };
  } catch {
    return { error: t("提交的内容不对，刷新页面再试", "Invalid data; refresh and try again") };
  }
  let before: TierMap;
  try {
    ({ map: before } = await loadTierMap());
  } catch (e) {
    return { error: t(`查 Marzban 入站出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
  // 只改表里已有的入站（页面上列出来的），别的原样留着
  const merged: TierMap = { ...before };
  const changes: string[] = [];
  for (const [tag, f] of Object.entries(next)) {
    if (!(tag in before)) continue;
    const diff = TIERS.filter((k) => before[tag][k] !== f[k]).map((k) => `${f[k] ? "+" : "-"}${tierName(k, "zh")}`);
    if (diff.length) changes.push(`${tag} ${diff.join(" ")}`);
    merged[tag] = f;
  }
  for (const tier of TIERS) {
    if (site.plans.some((p) => p.tier === tier) && !Object.values(merged).some((f) => f[tier]))
      return { error: t(`「${tierName(tier, lang)}」一个节点都没勾，这一档的客人开通会失败`, `"${tierName(tier, lang)}" has no nodes; customers on it couldn't be activated`) };
  }
  if (!changes.length) return { ok: t("没有改动", "Nothing changed") };
  await setSetting("inbound_tiers", merged, admin.email);
  await logAdmin(admin, "tiers.save", "节点分档", changes.join("；"));
  revalidatePath("/admin/tiers");
  return { ok: t(`已保存（${changes.length} 个节点有改动）。只对以后新买、续费的客人生效，已经买了的去「节点管理」里推送或收回`, `Saved (${changes.length} node(s) changed). Only affects new and renewed subscriptions; use Push / Withdraw for existing ones`) };
}

// ---- 加速试用活动 ----

// 页面上的时间是北京时间（datetime-local，不带时区）
const bjt = (v: string): number | null | "bad" => {
  if (!v.trim()) return null;
  const ms = Date.parse(`${v.trim()}+08:00`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : "bad";
};

const fmtBjt = (x: number | null) => (x == null ? "不限" : new Date((x + 8 * 3600) * 1000).toISOString().slice(0, 16).replace("T", " "));
const madeText = (made: string[], t: (zh: string, en: string) => string) =>
  made.length ? t(`新建了 ${made.length} 个试用版节点，等它们从老客人身上去掉（几分钟）后自动启用。`, ` Created ${made.length} trial node(s); they switch on automatically in a few minutes.`) : "";

// 活动设置：送哪些节点、送几天、起止时间。开没开不在这里改（用设置下面单独的「开始活动」「结束活动」按钮）。
// 活动开着时保存，新勾的中转先建好试用版（核心配置改一次，Xray 重启几秒）
export async function adminSaveTrial(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const days = Number(String(form.get("days") ?? "").trim());
  if (!Number.isInteger(days) || days < 1 || days > 30) return { error: t("送的天数要写 1 到 30 的整数", "Days must be a whole number from 1 to 30") };
  const from = bjt(String(form.get("from") ?? ""));
  const until = bjt(String(form.get("until") ?? ""));
  if (from === "bad" || until === "bad") return { error: t("时间格式不对", "Invalid time") };
  if (from != null && until != null && until <= from) return { error: t("结束时间要晚于开始时间", "End must be after start") };
  // 送哪些节点：只认微林中转（不是试用版的）
  let candidates: string[];
  try {
    const { all } = await loadTierMap();
    candidates = trialCandidates(all);
  } catch (e) {
    return { error: t(`查 Marzban 入站出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
  const tags = form.getAll("tags").map(String).filter((x) => candidates.includes(x));
  const before = await trialConfig();
  if (before.enabled && !tags.length) return { error: t("活动开着，至少要勾一个送的节点；不想送了就点下面的「结束活动」", "The campaign is on, so pick at least one node; use End campaign below to stop") };
  let made: string[] = [];
  try {
    if (before.enabled) made = await ensureTrialCopies(tags, admin.email);
  } catch (e) {
    return { error: t(`建试用版节点出错，设置没保存：${errText(e)}`, `Couldn't create trial nodes, nothing saved: ${errText(e)}`) };
  }
  // 开着时改了起止时间算一次新活动：客人可以再拿一次（只改送哪些节点、天数不算）
  const base = { enabled: before.enabled, tags, days, from, until };
  const next = { ...base, campaign: nextCampaign(before, base, nowSec()) };
  await setSetting("accel_trial", next, admin.email);
  await logAdmin(
    admin,
    "trial.save",
    "加速试用",
    `送 ${days} 天：${tags.join("、") || "无"}；北京时间 ${fmtBjt(from)} 到 ${fmtBjt(until)}${before.enabled && next.campaign !== before.campaign ? "；算新一次活动，客人可以再拿一次" : ""}${made.length ? `；新建试用版节点 ${made.join("、")}（Xray 重启了一次）` : ""}`,
  );
  revalidatePath("/admin/tiers");
  return { ok: t("设置已保存。", "Settings saved.") + madeText(made, t) };
}

// 开始活动：按保存好的设置打开（算新一次活动，客人可以再拿一次）。勾的中转先建好试用版（第一次建 Xray 重启几秒）
export async function adminStartTrial(): Promise<FormState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const before = await trialConfig();
  if (before.enabled) return { ok: t("活动已经开着", "The campaign is already on") };
  if (!before.tags?.length) return { error: t("先在上面勾送哪些节点、点「保存设置」，再开始活动", "Pick the nodes above and save the settings first") };
  let made: string[] = [];
  try {
    made = await ensureTrialCopies(before.tags, admin.email);
  } catch (e) {
    return { error: t(`建试用版节点出错，活动没开始：${errText(e)}`, `Couldn't create trial nodes; campaign not started: ${errText(e)}`) };
  }
  const base = { ...before, enabled: true };
  await setSetting("accel_trial", { ...base, campaign: nextCampaign(before, base, nowSec()) }, admin.email);
  await logAdmin(admin, "trial.start", "加速试用", `开始活动：送 ${before.days} 天：${before.tags.join("、")}${made.length ? `；新建试用版节点 ${made.join("、")}（Xray 重启了一次）` : ""}`);
  revalidatePath("/admin/tiers");
  return { ok: t("活动已开始，活动时间内客人付费开通或续费就会送。", "Campaign started; paying customers get the trial during the campaign.") + madeText(made, t) };
}

// 结束活动（应急中断）：马上不再送。revoke：同时把已经送出去的全部收回（到期时间改成现在，马上处理一批，剩下的定时任务 5 分钟内收完）
export async function adminStopTrial(revoke: boolean): Promise<FormState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const before = await trialConfig();
  await setSetting("accel_trial", { ...before, enabled: false }, admin.email);
  let taken = 0;
  let left = 0;
  if (revoke) {
    const now = nowSec();
    await db().prepare("UPDATE marzban_users SET trial_until = ? WHERE trial_until IS NOT NULL AND trial_until > ?").bind(now, now).run();
    // 一批 20 个，这次请求里最多做 3 批
    for (let i = 0; i < 3; i++) {
      const r = await expireTrials(now);
      taken += r.done.length;
      if (r.done.length + r.failed.length < 20) break;
    }
    left = ((await db().prepare("SELECT COUNT(*) AS n FROM marzban_users WHERE trial_until IS NOT NULL").first<{ n: number }>())?.n ?? 0) as number;
  }
  await logAdmin(admin, revoke ? "trial.stop_revoke" : "trial.stop", "加速试用", revoke ? `结束活动并收回已送的：收回 ${taken} 个${left ? `，还剩 ${left} 个由定时任务收回` : ""}` : "结束活动（已送的照常到期）");
  revalidatePath("/admin/tiers");
  if (!revoke) return { ok: t("活动已结束，不再送新的；已经送出去的照常用到期。", "Campaign ended; no new trials. Trials already given run their course.") };
  return {
    ok: left
      ? t(`活动已结束，收回了 ${taken} 个试用，还剩 ${left} 个，5 分钟内自动收完。`, `Campaign ended; took back ${taken} trial(s), ${left} more within 5 minutes.`)
      : t(`活动已结束，已收回全部 ${taken} 个试用。`, `Campaign ended; all ${taken} trial(s) taken back.`),
  };
}

// ---- 推送 / 撤回 ----

export type PushChange = { username: string; add: string[]; remove: string[] };
export type PushState = (FormState & { changes?: PushChange[]; skipped?: string[]; remaining?: number }) | undefined;

type PushInput = { tags: string[]; mode: "push" | "pull"; target: TierId | "users"; usernames: string[] };

function parsePush(form: FormData): PushInput | null {
  let tags: string[];
  try {
    tags = (JSON.parse(String(form.get("tags") ?? "[]")) as unknown[]).filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
  const mode = form.get("mode") === "pull" ? "pull" : "push";
  const target = String(form.get("target") ?? "");
  const usernames = String(form.get("usernames") ?? "")
    .split(/[\s,，、]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (target !== "users" && !TIERS.includes(target as TierId)) return null;
  return { tags, mode, target: target as TierId | "users", usernames: [...new Set(usernames)] };
}

// 算出每个订阅会多 / 少哪些节点。skipped：查不到的、管理员订阅、撤回后一个节点都不剩的
async function planPush(p: PushInput): Promise<{ changes: (PushChange & { next: string[] })[]; skipped: string[] } | { error: string }> {
  const { t } = await getT();
  if (!p.tags.length) return { error: t("先选节点", "Pick the nodes first") };
  const { all } = await loadTierMap();
  const tags = p.tags.filter((x) => all.includes(x));
  if (!tags.length) return { error: t("勾的节点 Marzban 上都没有了，刷新看看", "Those nodes no longer exist on Marzban; refresh") };
  const admins = new Set(
    (await db().prepare("SELECT marzban_username FROM marzban_users WHERE is_admin = 1").all<{ marzban_username: string }>()).results.map((r) => r.marzban_username),
  );
  const skipped: string[] = [];
  let users: MarzbanUser[];
  if (p.target === "users") {
    if (!p.usernames.length) return { error: t("先选客人", "Pick customers first") };
    if (p.usernames.length > 1000) return { error: t("一次最多 1000 个", "At most 1000 at a time") };
    // 勾的多时一个一个查太费请求：少的逐个查，多的一次把所有用户拉回来再挑
    users = [];
    if (p.usernames.length <= 5) {
      for (const name of p.usernames) {
        const u = await findUser(name);
        if (u) users.push(u);
        else skipped.push(t(`${name}（Marzban 上没有）`, `${name} (not on Marzban)`));
      }
    } else {
      const byName = new Map((await listUsers({ offset: 0, limit: 10000 })).users.map((u) => [u.username, u]));
      for (const name of p.usernames) {
        const u = byName.get(name);
        if (u) users.push(u);
        else skipped.push(t(`${name}（Marzban 上没有）`, `${name} (not on Marzban)`));
      }
    }
  } else {
    const tier = p.target;
    const planIds = site.plans.filter((pl) => planTier(pl) === tier).map((pl) => pl.id);
    const { results } = await db()
      .prepare(`SELECT marzban_username FROM marzban_users WHERE plan_id IN (SELECT value FROM json_each(?)) AND is_admin = 0`)
      .bind(JSON.stringify(planIds))
      .all<{ marzban_username: string }>();
    const names = new Set(results.map((r) => r.marzban_username));
    // 一次把所有用户拉回来，比一个一个查省请求
    const list = await listUsers({ offset: 0, limit: 10000 });
    users = list.users.filter((u) => names.has(u.username));
  }
  const changes: (PushChange & { next: string[] })[] = [];
  for (const u of users) {
    if (admins.has(u.username)) {
      skipped.push(t(`${u.username}（管理员订阅，本来就有全部节点）`, `${u.username} (admin, already has everything)`));
      continue;
    }
    const current = u.inbounds?.vless ?? [];
    const next = applyPush(current, tags, p.mode, all);
    if (!next) {
      skipped.push(t(`${u.username}（收回以后一个节点都不剩了，不改）`, `${u.username} (would have no nodes left)`));
      continue;
    }
    const add = next.filter((x) => !current.includes(x));
    const remove = current.filter((x) => !next.includes(x));
    if (add.length || remove.length) changes.push({ username: u.username, add, remove, next });
  }
  return { changes, skipped };
}

export async function adminPushPreview(_: PushState, form: FormData): Promise<PushState> {
  await requireAdmin();
  const { t } = await getT();
  const p = parsePush(form);
  if (!p) return { error: t("提交的内容不对，刷新页面再试", "Invalid data; refresh and try again") };
  try {
    const r = await planPush(p);
    if ("error" in r) return { error: r.error };
    const changes = r.changes.map(({ username, add, remove }) => ({ username, add, remove }));
    return {
      ok: changes.length ? t(`会影响 ${changes.length} 个客人`, `${changes.length} customer(s) will change`) : t("没有客人需要改（都已经是这样了）", "Nobody needs changing"),
      changes,
      skipped: r.skipped,
    };
  } catch (e) {
    return { error: t(`查 Marzban 出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
}

export async function adminPushApply(_: PushState, form: FormData): Promise<PushState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const p = parsePush(form);
  if (!p) return { error: t("提交的内容不对，刷新页面再试", "Invalid data; refresh and try again") };
  let plan;
  try {
    plan = await planPush(p);
  } catch (e) {
    return { error: t(`查 Marzban 出错，什么都没改：${errText(e)}`, `Marzban error; nothing changed: ${errText(e)}`) };
  }
  if ("error" in plan) return { error: plan.error };
  const batch = plan.changes.slice(0, BATCH);
  const done: string[] = [];
  const failed: string[] = [];
  for (const c of batch) {
    try {
      await modifyUser(c.username, { inbounds: { vless: c.next } });
      done.push(c.username);
    } catch (e) {
      failed.push(`${c.username}（${errText(e)}）`);
    }
  }
  const remaining = plan.changes.length - batch.length;
  const who = p.target === "users" ? `单独 ${p.usernames.length} 个` : `所有${tierName(p.target, "zh")}用户`;
  await logAdmin(
    admin,
    p.mode === "push" ? "tiers.push" : "tiers.pull",
    who,
    `${p.tags.join("、")}；改了 ${done.length} 个${done.length ? `：${done.join("、")}` : ""}${failed.length ? `；失败：${failed.join("、")}` : ""}`,
  );
  revalidatePath("/admin/tiers");
  const verb = p.mode === "push" ? t("推送", "Pushed to") : t("收回", "Took back from");
  const rest = remaining ? t(`，还剩 ${remaining} 个，再点一次「确定」`, `; ${remaining} left, click Apply again`) : "";
  if (failed.length) return { error: t(`${verb}了 ${done.length} 个客人，失败 ${failed.length} 个：${failed.join("、")}。可以再点一次重试${rest}`, `${verb} ${done.length}, failed ${failed.length}: ${failed.join(", ")}. Click again to retry${rest}`), remaining };
  return { ok: t(p.mode === "push" ? `已推送给 ${done.length} 个客人，客人更新订阅后生效${rest}` : `已从 ${done.length} 个客人收回，客人更新订阅后生效${rest}`, `${verb} ${done.length} subscription(s); takes effect when customers update${rest}`), remaining };
}

// ---- 收回单独推送的节点（按客人：每个客人收回哪几个）----

type PullItem = { username: string; tags: string[] };

function parsePull(form: FormData): PullItem[] | null {
  try {
    const raw = JSON.parse(String(form.get("items") ?? "[]")) as unknown;
    if (!Array.isArray(raw)) return null;
    const out: PullItem[] = [];
    for (const r of raw as { username?: unknown; tags?: unknown }[]) {
      if (typeof r?.username !== "string" || !Array.isArray(r.tags)) return null;
      const tags = r.tags.filter((x): x is string => typeof x === "string");
      if (tags.length) out.push({ username: r.username, tags });
    }
    return out;
  } catch {
    return null;
  }
}

// 每个客人收回后的节点列表。管理员订阅、Marzban 上没有的、收完一个节点都不剩的跳过
async function planPull(items: PullItem[]): Promise<{ changes: (PushChange & { next: string[] })[]; skipped: string[] } | { error: string }> {
  const { t } = await getT();
  if (!items.length) return { error: t("先勾要收回的节点", "Pick nodes to take back first") };
  if (items.length > 1000) return { error: t("一次最多 1000 个", "At most 1000 at a time") };
  const admins = new Set(
    (await db().prepare("SELECT marzban_username FROM marzban_users WHERE is_admin = 1").all<{ marzban_username: string }>()).results.map((r) => r.marzban_username),
  );
  const byName =
    items.length <= 5
      ? null
      : new Map((await listUsers({ offset: 0, limit: 10000 })).users.map((u) => [u.username, u]));
  const skipped: string[] = [];
  const changes: (PushChange & { next: string[] })[] = [];
  for (const it of items) {
    const u = byName ? byName.get(it.username) : await findUser(it.username);
    if (!u) {
      skipped.push(t(`${it.username}（Marzban 上没有）`, `${it.username} (not on Marzban)`));
      continue;
    }
    if (admins.has(u.username)) {
      skipped.push(t(`${u.username}（管理员订阅，不收回）`, `${u.username} (admin)`));
      continue;
    }
    const current = u.inbounds?.vless ?? [];
    const next = current.filter((x) => !it.tags.includes(x));
    if (!next.length) {
      skipped.push(t(`${u.username}（收回以后一个节点都不剩了，不改）`, `${u.username} (would have no nodes left)`));
      continue;
    }
    const remove = current.filter((x) => !next.includes(x));
    if (remove.length) changes.push({ username: u.username, add: [], remove, next });
  }
  return { changes, skipped };
}

export async function adminPullPreview(_: PushState, form: FormData): Promise<PushState> {
  await requireAdmin();
  const { t } = await getT();
  const items = parsePull(form);
  if (!items) return { error: t("提交的内容不对，刷新页面再试", "Invalid data; refresh and try again") };
  try {
    const r = await planPull(items);
    if ("error" in r) return { error: r.error };
    const changes = r.changes.map(({ username, add, remove }) => ({ username, add, remove }));
    return {
      ok: changes.length ? t(`会影响 ${changes.length} 个客人`, `${changes.length} customer(s) will change`) : t("没有客人需要改（都已经收回了）", "Nobody needs changing"),
      changes,
      skipped: r.skipped,
    };
  } catch (e) {
    return { error: t(`查 Marzban 出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
}

export async function adminPullApply(_: PushState, form: FormData): Promise<PushState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const items = parsePull(form);
  if (!items) return { error: t("提交的内容不对，刷新页面再试", "Invalid data; refresh and try again") };
  let plan;
  try {
    plan = await planPull(items);
  } catch (e) {
    return { error: t(`查 Marzban 出错，什么都没改：${errText(e)}`, `Marzban error; nothing changed: ${errText(e)}`) };
  }
  if ("error" in plan) return { error: plan.error };
  const batch = plan.changes.slice(0, BATCH);
  const done: string[] = [];
  const failed: string[] = [];
  for (const c of batch) {
    try {
      await modifyUser(c.username, { inbounds: { vless: c.next } });
      done.push(`${c.username}（-${c.remove.join("、-")}）`);
    } catch (e) {
      failed.push(`${c.username}（${errText(e)}）`);
    }
  }
  const remaining = plan.changes.length - batch.length;
  await logAdmin(admin, "tiers.pull", `${items.length} 个客人`, `收回了 ${done.length} 个${done.length ? `：${done.join("、")}` : ""}${failed.length ? `；失败：${failed.join("、")}` : ""}`);
  revalidatePath("/admin/tiers");
  const rest = remaining ? t(`，还剩 ${remaining} 个，再点一次「确定」`, `; ${remaining} left, click again`) : "";
  if (failed.length) return { error: t(`收回了 ${done.length} 个客人，失败 ${failed.length} 个：${failed.join("、")}。可以再点一次重试${rest}`, `Took back from ${done.length}, failed ${failed.length}. Click again to retry${rest}`), remaining };
  return { ok: t(`已从 ${done.length} 个客人收回，客人更新订阅后生效${rest}`, `Took back from ${done.length} customer(s)${rest}`), remaining };
}

// ---- 新节点从老客人身上去掉：现在处理一批 ----
export async function adminRunExclude(): Promise<FormState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  let r;
  try {
    r = await processPendingExclude();
  } catch (e) {
    return { error: t(`查 Marzban 出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
  if (r.done.length || r.failed.length) await logAdmin(admin, "tiers.exclude_new", r.tags.join("、"), `去掉了 ${r.done.length} 个${r.failed.length ? `；失败：${r.failed.join("、")}` : ""}；还剩 ${r.remaining} 个`);
  revalidatePath("/admin/tiers");
  if (r.failed.length) return { error: t(`这批处理了 ${r.done.length} 个，${r.failed.join("、")} 没改成，再点一次重试`, `Done ${r.done.length}; failed: ${r.failed.join(", ")}`) };
  return { ok: r.remaining ? t(`这批处理了 ${r.done.length} 个，还剩 ${r.remaining} 个，可以再点一次`, `Did ${r.done.length}; ${r.remaining} left`) : t("处理完了，老客人身上已经没有新节点", "Done; no customer has the new node now") };
}

// ---- 管理员订阅 ----

// 打开：马上勾上全部节点，以后的新节点也自动给（打开「节点分档」页时补）。
// 关掉：按他的套餐退回那一档的节点（没记套餐的按高速）
export async function adminSetSubAdmin(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const { t } = await getT();
  const username = String(form.get("username") ?? "");
  const on = form.get("on") === "1";
  let vless: string[];
  try {
    const u = await findUser(username);
    if (!u) return { error: t(`Marzban 上没有 ${username}`, `${username} not found on Marzban`) };
    const { map, all } = await loadTierMap();
    if (on) vless = [...all];
    else {
      const row = await db().prepare("SELECT plan_id FROM marzban_users WHERE marzban_username = ?").bind(username).first<{ plan_id: string | null }>();
      const plan = row?.plan_id ? site.plans.find((p) => p.id === row.plan_id) : undefined;
      vless = tierTags(map, planTier(plan), all);
      if (!vless.length) return { error: t("他的档位一个节点都没勾，先去勾选表勾上", "Their tier has no nodes; tick some first") };
    }
    await modifyUser(username, { inbounds: { vless } });
  } catch (e) {
    return { error: t(`改 Marzban 出错：${errText(e)}`, `Marzban error: ${errText(e)}`) };
  }
  await db()
    .prepare(
      `INSERT INTO marzban_users (marzban_username, is_admin) VALUES (?1, ?2)
       ON CONFLICT (marzban_username) DO UPDATE SET is_admin = excluded.is_admin`,
    )
    .bind(username, on ? 1 : 0)
    .run();
  await logAdmin(admin, on ? "user.admin_on" : "user.admin_off", username, `节点：${vless.join("、")}`);
  revalidatePath(`/admin/users/${encodeURIComponent(username)}`);
  revalidatePath("/admin/tiers");
  return {
    ok: on
      ? t(`已设成管理员订阅，勾上了全部 ${vless.length} 个节点`, `Now an admin subscription with all ${vless.length} nodes`)
      : t(`已取消管理员，退回 ${vless.length} 个节点`, `No longer admin; back to ${vless.length} node(s)`),
  };
}
