import { requireAdmin } from "@/lib/admin";
import { db, nowSec } from "@/lib/env";
import { getCoreConfig, getHosts, listUsers, userUsage, type CoreConfig, type ProxyHost } from "@/lib/marzban";
import { activateTrialCopies, loadTierMap, onTrialCount, pendingExclude, syncAdmins, trialConfig, trialCopies } from "@/lib/tier-store";
import { hostLabel, isTrialCopy, parseTags, planTier, relayLanding, tierTags, TIERS, trialActive, trialCandidates, trialCopiesWanted, trialRemark, trialWindow, usageSummary, type TierMap } from "@/lib/tiers";
import { planName, tierName } from "@/lib/plan-text";
import { getT } from "@/lib/lang";
import { pick } from "@/lib/i18n";
import { formatBytes, formatExpire, statusLabel } from "@/lib/format";
import { site } from "@/site.config";
import AdminHeader from "../AdminHeader";
import { param, Tabs } from "../ui";
import TierTable from "./TierTable";
import TrialForm from "./TrialForm";
import TrialControls from "./TrialControls";
import NodeManager from "./NodeManager";
import AdminSubs from "./AdminSubs";
import PendingExclude from "./PendingExclude";
import type { NodeInfo, SubRow, TierInfo, TrialNode } from "./types";

export const dynamic = "force-dynamic";

// 北京时间，给 datetime-local 当默认值
const bjtInput = (x: number | null) => (x == null ? "" : new Date((x + 8 * 3600) * 1000).toISOString().slice(0, 16));


// 节点分档：分三个标签页——每一档能用哪些节点、加速试用活动、给已有订阅推送 / 撤回。
// 打开这一页（不管哪个标签）时：Marzban 上新加的入站登记成「只有管理员」，并补给管理员订阅
export default async function TiersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireAdmin();
  const { t, lang } = await getT();
  const sp = await searchParams;
  // 「节点管理」以前叫 push / open / close，旧链接也认
  const tabParam = ["push", "open", "close"].includes(param(sp, "tab")) ? "nodes" : param(sp, "tab");
  const tab = (["tiers", "trial", "nodes"] as const).find((x) => x === tabParam) ?? "tiers";

  let error = "";
  let map: TierMap = {};
  let all: string[] = [];
  let added: string[] = [];
  let synced: string[] = [];
  let hosts: Record<string, ProxyHost[]> = {};
  try {
    ({ map, all, added } = await loadTierMap());
    synced = await syncAdmins(all);
    // 试用版节点：老客人身上都去掉了就启用 Host（定时任务也会做，这里打开页面时顺手）
    await activateTrialCopies().catch((e) => console.error("trial: 启用试用版节点出错", e));
    hosts = await getHosts();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  // 节点在后台叫什么：Host 备注里的城市名（「🇯🇵 大阪」），取不到就是 tag
  // 试用版节点（加速试用自动建的）不在分档表、推送里列，只在「加速试用」里显示
  const nodes: NodeInfo[] = all.filter((tag) => !isTrialCopy(tag)).map((tag) => ({ tag, label: hostLabel(hosts[tag], site.brand) }));
  const nameOf = (tag: string) => nodes.find((n) => n.tag === tag)?.label ?? hostLabel(hosts[tag], site.brand) ?? tag;
  const shownAdded = added.filter((tag) => !isTrialCopy(tag));

  // 每一档：对应哪些套餐（价目表上的「套餐一」）、现在有多少个订阅（按记的套餐，不算管理员订阅）
  const counts = (
    await db()
      .prepare("SELECT plan_id, COUNT(*) AS n FROM marzban_users WHERE plan_id IS NOT NULL AND is_admin = 0 GROUP BY plan_id")
      .all<{ plan_id: string; n: number }>()
  ).results;
  const tiers: TierInfo[] = TIERS.map((id) => {
    const plans = site.plans.filter((p) => !p.codeOnly && planTier(p) === id);
    const groups = [...new Set(plans.map((p) => p.group ?? p.name))];
    const titles = groups.map((g) => {
      const title = site.planGroups?.[g]?.title;
      return title ? pick(title, lang) : g;
    });
    const ids = new Set(site.plans.filter((p) => planTier(p) === id).map((p) => p.id));
    return { id, label: tierName(id, lang), plans: titles.join(t("、", ", ")), users: counts.filter((c) => ids.has(c.plan_id)).reduce((s, c) => s + c.n, 0) };
  });

  const trial = await trialConfig();
  const now = nowSec();
  // 加速试用能送的节点（微林中转），每个：试用版建到哪一步、哪些档本来就有、落地节点哪些档没有
  let trialNodes: TrialNode[] = [];
  let picked: string[] = [];
  if (tab === "trial" && all.length) {
    const copies = await trialCopies();
    // 没启用的试用版：活动开着或有人在试用 = 等着启用；否则是活动结束后停用的
    const wanted = trialCopiesWanted(trial, await onTrialCount());
    // 核心配置只用来找中转落到哪个节点（里面有私钥，只在这里读，不往页面上传）
    const core: CoreConfig | null = await getCoreConfig().catch(() => null);
    const cands = trialCandidates(all);
    trialNodes = cands.map((tag) => {
      const c = copies[tag];
      const exists = !!c && all.includes(c.tag);
      const landing = core ? relayLanding(core, tag) : null;
      const srcRemark = hosts[tag]?.find((h) => !h.is_disabled)?.remark ?? hosts[tag]?.[0]?.remark ?? tag;
      return {
        tag,
        label: nameOf(tag),
        copy: !exists ? "none" : c.ready ? "ready" : wanted ? "pending" : "off",
        copyLabel: trialRemark(srcRemark, site.brand).replace("{USERNAME}", t("用户名", "username")),
        has: (["standard", "fast"] as const).filter((k) => tierTags(map, k, all).includes(tag)).map((k) => tierName(k, lang)),
        landing: landing ? nameOf(landing) : null,
        landingMissing: landing ? (["standard", "fast"] as const).filter((k) => !tierTags(map, k, all).includes(landing)).map((k) => tierName(k, lang)) : [],
      };
    });
    picked = trial.tags ?? [];
  }
  const active = trialActive(trial, now);
  const trials =
    tab === "trial"
      ? (
          await db()
            .prepare("SELECT marzban_username, trial_until FROM marzban_users WHERE trial_until IS NOT NULL ORDER BY trial_until")
            .all<{ marzban_username: string; trial_until: number }>()
        ).results
      : [];
  // 每个试用订阅在试用期间、和试用前同样天数里各节点用了多少（Marzban 按节点服务器记，中转落地的那台含直连流量）。
  // 一次请求子请求有限，最多查前 20 个；查不到的不显示
  const USAGE_MAX = 20;
  type Use = ReturnType<typeof usageSummary>;
  const trialUse = new Map<string, { during: Use; before: Use; days: number }>();
  await Promise.all(
    trials.slice(0, USAGE_MAX).map(async (r) => {
      const w = trialWindow(r.trial_until, trial.days, now);
      if (w.end <= w.start) return;
      try {
        const [during, before] = await Promise.all([
          userUsage(r.marzban_username, new Date(w.start * 1000), new Date(w.end * 1000)),
          userUsage(r.marzban_username, new Date(w.prevStart * 1000), new Date(w.start * 1000)),
        ]);
        trialUse.set(r.marzban_username, { during: usageSummary(during.usages), before: usageSummary(before.usages), days: (w.end - w.start) / 86400 });
      } catch (e) {
        console.error(`trial: 查 ${r.marzban_username} 试用期间流量失败`, e);
      }
    }),
  );
  const admins = (await db().prepare("SELECT marzban_username FROM marzban_users WHERE is_admin = 1").all<{ marzban_username: string }>()).results.map(
    (r) => r.marzban_username,
  );

  let subs: SubRow[] = [];
  // 所有订阅（不含管理员订阅），带档位、客人、状态、现在的节点：节点管理勾选、管理员订阅的下拉、新节点还剩几个客人没去掉都用。
  // Marzban 用户列表一次拉回来
  {
    try {
      const rows = (
        await db()
          .prepare(
            `SELECT m.marzban_username, m.plan_id, m.is_admin, m.trial_inbounds, m.trial_until, COALESCE(c.wechat, c.email, m.wechat) AS who
             FROM marzban_users m
             LEFT JOIN subscriptions s ON s.marzban_username = m.marzban_username
             LEFT JOIN customers c ON c.id = s.customer_id`,
          )
          .all<{ marzban_username: string; plan_id: string | null; is_admin: number; trial_inbounds: string | null; trial_until: number | null; who: string | null }>()
      ).results;
      const bound = (
        await db()
          .prepare("SELECT s.marzban_username, COALESCE(c.wechat, c.email) AS who FROM subscriptions s JOIN customers c ON c.id = s.customer_id")
          .all<{ marzban_username: string; who: string | null }>()
      ).results;
      const info = new Map(rows.map((r) => [r.marzban_username, r]));
      const whoOf = new Map(bound.map((r) => [r.marzban_username, r.who]));
      const { users } = await listUsers({ offset: 0, limit: 10000 });
      subs = users
        .filter((u) => info.get(u.username)?.is_admin !== 1)
        .map((u) => {
          const r = info.get(u.username);
          const plan = r?.plan_id ? site.plans.find((p) => p.id === r.plan_id) : undefined;
          return {
            username: u.username,
            tier: plan ? planTier(plan) : null,
            plan: plan ? planName(plan, lang) : null,
            who: r?.who ?? whoOf.get(u.username) ?? null,
            status: u.status,
            statusText: statusLabel(u.status, lang, { short: true }).text,
            vless: u.inbounds?.vless ?? [],
            trial: r?.trial_until ? { tags: parseTags(r.trial_inbounds), until: formatExpire(r.trial_until, lang) } : null,
          };
        })
        .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.username.localeCompare(b.username));
    } catch (e) {
      error ||= e instanceof Error ? e.message : String(e);
    }
  }

  // 新节点还在从老客人身上去掉：还剩几个客人挂着它（不算管理员订阅）
  const pending = await pendingExclude();
  const pendingLeft = pending.length ? subs.filter((x) => x.vless.some((g) => pending.includes(g))).length : 0;

  const trialBadge = active ? t("进行中", "Running") : trial.enabled ? t("不在活动时间", "Scheduled / ended") : t("已关闭", "Off");

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <AdminHeader email={admin.email} />
      <h1 className="mt-4 mb-4 text-2xl font-bold">{t("节点分档", "Node tiers")}</h1>
      {error && (
        <div role="alert" className="alert alert-error alert-soft mb-4">
          {t("查 Marzban 出错：", "Marzban error: ")}
          {error}
        </div>
      )}
      {!!shownAdded.length && (
        <div role="status" className="alert alert-info alert-soft mb-4" data-testid="new-tags">
          {t(
            `发现 ${shownAdded.length} 个新节点：${shownAdded.map(nameOf).join("、")}。先设成只有管理员能用，自己测好了再在下面勾给需要的档位`,
            `Found ${shownAdded.length} new node(s): ${shownAdded.map(nameOf).join(", ")}. Admin-only for now; tick tiers below once tested`,
          )}
          {synced.length ? t(`（已给管理员订阅 ${synced.join("、")} 加上）`, ` (added to admin subscription ${synced.join(", ")})`) : ""}
        </div>
      )}
      {!shownAdded.length && !!synced.length && (
        <div role="status" className="alert alert-info alert-soft mb-4">
          {t(`已给管理员订阅 ${synced.join("、")} 补上全部节点`, `Admin subscription(s) ${synced.join(", ")} now have all nodes`)}
        </div>
      )}

      {!!pending.length && <PendingExclude names={pending.map(nameOf)} remaining={pendingLeft} />}

      <Tabs
        tabs={[
          { href: "/admin/tiers", label: t("每一档的节点", "Nodes per tier"), active: tab === "tiers" },
          { href: "/admin/tiers?tab=trial", label: `${t("加速试用", "Acceleration trial")} · ${trialBadge}`, active: tab === "trial" },
          { href: "/admin/tiers?tab=nodes", label: t("节点管理", "Manage nodes"), active: tab === "nodes" },
        ]}
      />

      {tab === "tiers" && (
        <section data-testid="tiers-section" className="flex flex-col gap-3">
          <p className="text-sm text-base-content/60">
            {t(
              "勾上 = 这一档的套餐能用这个节点。哪一档都没勾的只有管理员能用，新加的节点默认就是这样。改了只对以后新买、续费的客人生效；已经买了的客人，去「节点管理」里推送或收回。",
              "Ticked = plans in that tier can use the node. Nodes with nothing ticked are admin-only, the default for new nodes. Changes affect new and renewed subscriptions; use Push / withdraw for existing ones.",
            )}
          </p>
          <TierTable nodes={nodes} map={map} tiers={tiers} adminLabel={tierName("admin", lang)} />
          <AdminSubs admins={admins} candidates={subs} />
        </section>
      )}

      {tab === "trial" && (
        <section data-testid="trial-section" className="card bg-base-100 shadow-sm">
          <div className="card-body gap-3 p-4">
            <h2 className="font-bold">{t("加速试用活动", "Acceleration trial")}</h2>
            <ul className="list-inside list-disc text-sm text-base-content/70">
              <li>{t("活动期间，客人付费新开或续费标准、高速套餐时，额外送下面勾的微林加速节点", "During the campaign, paid Standard or Fast purchases and renewals also get the VX.link relay nodes ticked below")}</li>
              <li>{t("送的是自动建的「试用版」：线路一样，客户端里叫「🎁试用 …」，极速客人看到的节点名字不受影响", "They get an auto-created trial copy: same route, shown as \"🎁试用 …\" in apps; Premium customers' names are unaffected")}</li>
              <li>{t("每次活动每个客人只送一次；结束后再开始、或者开着时改了活动时间，算新一次活动，客人可以再拿一次", "Once per customer per campaign; starting again or changing the dates while it runs starts a new campaign")}</li>
              <li>{t("到期前一天给客人发邮件提醒（可以升级极速继续用），送的天数到了自动收回；这期间升到极速的不收回", "Customers get an email the day before it ends; the nodes are removed after the trial days unless they upgrade to Premium")}</li>
              <li>{t("活动结束时间到了自动不再送，已经送出去的照常用到期；要马上停就点下面的「结束活动」，出问题要连已送的一起撤掉点「结束并收回已送的」", "After the end time no new trials are given; to stop now use End campaign, or End and take back to also remove trials already given")}</li>
            </ul>
            <TrialForm enabled={trial.enabled} days={trial.days} from={bjtInput(trial.from)} until={bjtInput(trial.until)} nodes={trialNodes} picked={picked} />
            {/* 开始 / 结束是单独的按钮，放在设置下面，点了马上生效；上面的表单只管设置 */}
            <TrialControls
              enabled={trial.enabled}
              status={active ? t("进行中", "Running") : trial.enabled ? t("已开始，不在活动时间内", "On, outside campaign time") : t("已关闭", "Off")}
              toMake={trialNodes.filter((n) => picked.includes(n.tag) && n.copy === "none").map((n) => n.label)}
              onTrial={trials.length}
            />
            <div className="divider my-0" />
            <h3 className="text-sm font-bold">{t(`正在试用的订阅（${trials.length} 个）`, `On trial now (${trials.length})`)}</h3>
            {trials.length > 0 && (
              <p className="text-xs text-base-content/50">
                {t(
                  "流量是试用开始到现在的用量，括号里按节点服务器分开，后面是试用前同样天数的用量，用来对比。Marzban 只按服务器记，中转落地的那台（比如大阪中转落到大阪）包含他走直连的流量。",
                  "Traffic from trial start until now, split by node server in brackets, followed by the same number of days before the trial for comparison. Marzban counts per server, so the relay's landing server includes direct traffic too.",
                )}
              </p>
            )}
            {trials.length ? (
              <ul className="flex flex-col gap-2 text-sm text-base-content/70" data-testid="trial-list">
                {trials.map((r) => {
                  const u = trialUse.get(r.marzban_username);
                  return (
                    <li key={r.marzban_username} data-testid="trial-row">
                      <a className="link link-hover" href={`/admin/users/${encodeURIComponent(r.marzban_username)}`}>
                        {r.marzban_username}
                      </a>{" "}
                      · {t("到", "until")} {formatExpire(r.trial_until, lang)}
                      {u && (
                        <div className="text-xs" data-testid="trial-usage">
                          {t(`试用 ${u.days.toFixed(1)} 天共 `, `${u.days.toFixed(1)} day(s) on trial: `)}
                          <b>{formatBytes(u.during.total)}</b>
                          {u.during.nodes.length > 0 && `（${u.during.nodes.map((n) => `${n.name} ${formatBytes(n.bytes)}`).join("、")}）`}
                          <span className="text-base-content/50">
                            {" "}
                            · {t("试用前同样天数 ", "same days before: ")}
                            {formatBytes(u.before.total)}
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-base-content/50">{t("没有", "None")}</p>
            )}
          </div>
        </section>
      )}

      {tab === "nodes" && (
        <section data-testid="push-section">
          <p className="mb-3 text-sm text-base-content/60">
            {t(
              "「每一档的节点」里的勾选只管以后新买、续费的客人。已经买了的客人，在这里推送或收回节点。比如新加了大阪加速、勾给极速以后，在这里推送给现在的极速客人。管理员订阅本来就有全部节点，不用管。",
              "Tier ticks only apply to new and renewed customers. Push or take back nodes for existing customers here. Admin subscriptions already have everything.",
            )}
          </p>
          <NodeManager nodes={nodes} tiers={tiers} subs={subs} map={map} newNodes={pending} />
        </section>
      )}
    </div>
  );
}
