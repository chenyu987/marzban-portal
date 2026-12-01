import { requireAdmin } from "@/lib/admin";
import { getHosts, listInbounds, listNodes, type Inbound, type MarzbanNode, type ProxyHost } from "@/lib/marzban";
import { dnsZones, listARecords } from "@/lib/cloudflare-dns";
import { checkIPv4, hostsUsing, switchable, ttlText, type DnsRecord } from "@/lib/dns-switch";
import { agoText, readiness, roleFor, roleText, type Readiness } from "@/lib/standby";
import { standbyConfig, standbyIp } from "@/lib/standby-state";
import { nodeStatusLabel } from "@/lib/admin-users";
import { db, env, nowSec } from "@/lib/env";
import { parseProbes, PROBE_STALE } from "@/lib/probe";
import { failoverMode, failoverSources, readStates, switchHistory } from "@/lib/failover-run";
import { activeDowns, STANDBY_STALE } from "@/lib/failover";
import { readLogRows } from "@/lib/log-row";
import { getT } from "@/lib/lang";
import AdminHeader from "../AdminHeader";
import { SwitchForm } from "./DnsControls";
import AutoRefresh from "./AutoRefresh";

export const dynamic = "force-dynamic";

// 域名切换：节点地址用域名时，IP 被墙了在这里把域名指到备用 IP，客人不用更新订阅。
// 每个配置了的域名一张卡片，列出灰色云朵的 A 记录：指向哪个 IP、那个 IP 是面板里的哪个节点、哪些 Host 在用这个域名
export default async function DnsPage() {
  const admin = await requireAdmin();
  const { t, lang } = await getT();
  const en = lang === "en";
  const cfg = dnsZones();

  let nodes: MarzbanNode[] = [];
  let hosts: Record<string, ProxyHost[]> = {};
  let inbounds: Inbound[] = [];
  let marzbanError = "";
  try {
    const [n, h, ib] = await Promise.all([listNodes(), getHosts(), listInbounds()]);
    nodes = n;
    hosts = h;
    inbounds = Object.values(ib).flat();
  } catch (e) {
    marzbanError = e instanceof Error ? e.message : String(e);
  }
  const sbCfg = standbyConfig();
  const standbys = "error" in sbCfg ? [] : sbCfg.standbys.map((s) => ({ name: s.name, ip: standbyIp(s.name, nodes), node: nodes.find((n) => n.name === s.name) }));
  const standbyIps = new Set(standbys.map((s) => s.ip).filter(Boolean));
  // 面板里登记过的节点 IP，切换时可以直接选（备用机标出来）；也用来认出记录现在指向哪个节点
  const nodeByIp = new Map(nodes.filter((n) => "ip" in checkIPv4(n.address)).map((n) => [n.address, n.name]));
  const choices = [...nodeByIp].map(([ip, name]) => ({ ip, name, standby: standbyIps.has(ip) }));

  const zones =
    "error" in cfg
      ? []
      : await Promise.all(
          cfg.zones.map(async (z) => {
            try {
              return { zone: z.zone, records: await listARecords(z), error: "" };
            } catch (e) {
              return { zone: z.zone, records: [] as DnsRecord[], error: e instanceof Error ? e.message : String(e) };
            }
          }),
        );

  // 每台备用机：按现在的 DNS 算它应该是什么，再和它最近一次的回报（操作日志 standby.apply）比
  const now = nowSec();
  // 备用机最后一次来问的时间（standby.heartbeat，30 秒内来过不重写）：超过 2 分钟，自动切换就不会选它
  const sbBeats = await readLogRows("standby.heartbeat");
  const standbyRows = await Promise.all(
    standbys.map(async (s) => {
      const r = s.ip ? roleFor(s.ip, zones.flatMap((z) => z.records), hosts, inbounds) : null;
      const report = await db()
        .prepare("SELECT detail, created_at AS at FROM admin_logs WHERE action = 'standby.apply' AND target = ? ORDER BY id DESC LIMIT 1")
        .bind(s.name)
        .first<{ detail: string | null; at: number }>();
      const ready: Readiness = r && !("error" in r) ? readiness(r.role, report) : "unknown";
      return { s, r, st: s.node ? nodeStatusLabel(s.node.status, lang) : null, report, ready, beat: sbBeats.get(s.name)?.at ?? null };
    }),
  );

  // 国内检测机：最后一次来报告的时间和当时的情况（probe.heartbeat 那一行），最近几次「连不上 / 恢复」
  const prCfg = parseProbes((env() as unknown as { PROBES?: string }).PROBES);
  const mode = failoverMode();
  const sources = await failoverSources(now);
  // 现在还算数的「连不上」：地址认成节点名（域名 → 指向的 IP → 面板节点；备用机直接是 IP）
  const allRecords = zones.flatMap((z) => z.records);
  // 按节点合起来：哪几个来源说它连不上、最早什么时候、现在是不是已经切到别的 IP 了。
  // 报的就是现在这个 IP、但在域名最后一次改 IP 之前报的（比如修好后切回原 IP），已经作废，不列（和自动切换的判断一样）
  const { lastSwitch } = await switchHistory(now);
  const downGroups = new Map<string, { host: string; label: string; current: string; moved: boolean; sources: string[]; since: number }>();
  for (const s of activeDowns(await readStates(), sources, now)) {
    const current = allRecords.find((r) => r.name.toLowerCase() === s.host)?.content ?? s.host;
    const moved = s.ip !== null && s.ip !== current;
    if (!moved && s.since < (lastSwitch[s.host] ?? 0)) continue;
    // 名字按报告时的 IP 认（切到备用机以后，域名已经指向备用机了，但连不上的是原来那台）
    const g = downGroups.get(s.host) ?? { host: s.host, label: nodeByIp.get(s.ip ?? current) ?? s.host, current, moved, sources: [], since: s.since };
    g.sources.push(s.source);
    g.since = Math.min(g.since, s.since);
    if (moved && !g.moved) g.label = nodeByIp.get(s.ip!) ?? s.host;
    g.moved = g.moved || moved;
    downGroups.set(s.host, g);
  }
  const downs = [...downGroups.values()].map((g) => ({ ...g, sources: g.sources.sort(), all: g.sources.length >= Math.min(2, sources.length) && g.sources.length === sources.length }));
  const probeRows = await Promise.all(
    ("error" in prCfg ? [] : prCfg.probes).map(async (p) => ({
      name: p.name,
      hb: await db()
        .prepare("SELECT detail, created_at AS at FROM admin_logs WHERE action = 'probe.heartbeat' AND target = ? ORDER BY id DESC LIMIT 1")
        .bind(p.name)
        .first<{ detail: string | null; at: number }>(),
    })),
  );
  const { results: probeEvents } = probeRows.length
    ? await db()
        .prepare("SELECT admin_email, action, target, created_at AS at FROM admin_logs WHERE action IN ('probe.down', 'probe.up') ORDER BY id DESC LIMIT 5")
        .all<{ admin_email: string; action: string; target: string; at: number }>()
    : { results: [] };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <AdminHeader email={admin.email} />
      <h1 className="mt-4 mb-2 text-2xl font-bold">{t("域名切换", "Domain switch")}</h1>
      <p className="mb-4 text-sm text-base-content/60">
        {t(
          "节点被墙时，在这里把它的域名改到备用机或新 IP。客人不用更新订阅，1～5 分钟内自己连过去。",
          "When a node is blocked, point its domain at a standby or a new IP here. Customers don't need to update their subscription; they follow within 1-5 minutes.",
        )}
      </p>

      {"error" in cfg && (
        <div role="alert" className="alert alert-error alert-soft mb-4">
          {cfg.error}
        </div>
      )}
      {marzbanError && (
        <div role="alert" className="alert alert-warning alert-soft mb-4">
          {t("查 Marzban 出错，下面认不出节点和 Host：", "Marzban error, nodes and Hosts can't be matched below: ")}
          {marzbanError}
        </div>
      )}
      {!("error" in cfg) && cfg.zones.length === 0 && (
        <div className="card bg-base-100 shadow-sm">
          <div className="card-body gap-2 p-4 text-sm">
            <p className="font-bold">{t("还没配域名", "No domains configured")}</p>
            <p>
              {t(
                "在 Cloudflare 的 My Profile → API Tokens 建一个 token：权限选 Zone → DNS → Edit，Zone Resources 只选节点用的那个域名。然后在 portal 目录运行：",
                "In Cloudflare, create a token under My Profile → API Tokens with Zone → DNS → Edit, limited to the node domain only. Then run in the portal folder:",
              )}
            </p>
            <pre className="rounded-box bg-base-200 p-2 text-xs">npx wrangler secret put DNS_ZONES</pre>
            <p>{t("粘贴（几个域名就写几项，每项用自己的 token）：", "and paste (one item per domain, each with its own token):")}</p>
            <pre className="rounded-box bg-base-200 p-2 text-xs">{'[{"zone":"example.com","token":"..."}]'}</pre>
          </div>
        </div>
      )}

      {/* 自动切换的档位（AUTO_FAILOVER），见 docs/block-resilience.md「被墙后的自动切换」 */}
      {/* 做成一张醒目的卡片：边框和大标签跟着档位变色（开 = 绿、只提醒 = 黄、关 = 灰），有来源报连不上时整块红色提示 */}
      <div
        className={`card mb-4 border-2 bg-base-100 shadow-sm ${mode === "on" ? "border-success" : mode === "notify" ? "border-warning" : "border-base-300"}`}
        data-testid="failover-mode"
        data-mode={mode}
      >
        <div className="card-body gap-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-bold">{t("被墙自动切换", "Auto-failover")}</h2>
            <span className={`badge badge-lg font-bold ${mode === "on" ? "badge-success" : mode === "notify" ? "badge-warning" : "badge-neutral"}`}>
              {mode === "on" ? t("● 开：会自动切", "● On: switches automatically") : mode === "notify" ? t("● 只提醒：不改 DNS", "● Notify only: DNS untouched") : t("○ 关", "○ Off")}
            </span>
          </div>
          <p className="text-sm text-base-content/70">
          {mode === "on"
            ? t(
                "下面的检测来源都说某个节点连不上，就自动把它切到空闲的备用机，并发微信通知。切回原节点要在下面手动改。",
                "When all sources below report a node down, it's switched to a free standby automatically and you get a WeChat notice. Switching back is manual, below.",
              )
            : mode === "notify"
              ? t(
                  "下面的检测来源都说某个节点连不上时，只发微信提醒「会切到哪台备用机」，不改 DNS，要你在下面手动切。",
                  "When all sources below report a node down, you only get a WeChat notice saying which standby it would use; DNS is not changed, switch manually below.",
                )
              : t(
                  "检测到连不上只发邮件提醒，不会自动切，要切就在下面手动点。在 Cloudflare 把 AUTO_FAILOVER 设成 notify 或 on 打开。",
                  "Down reports only send an email; nothing is switched. Switch manually below, or set AUTO_FAILOVER to notify or on in Cloudflare.",
                )}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="failover-sources">
            <span className="text-base-content/60">{t("检测来源：", "Sources: ")}</span>
            {sources.length ? (
              sources.map((s) => (
                <span key={s.name} className="badge badge-outline">
                  {s.name}
                </span>
              ))
            ) : (
              <span className="text-base-content/60">{t("没有", "none")}</span>
            )}
            {sources.length < 2 && <span className="badge badge-error badge-soft">{t("要至少两个才会自动切", "needs at least two to switch automatically")}</span>}
          </div>
          {/* 现在还算数的「连不上」（微林的 20 分钟后作废） */}
          {downs.length === 0 ? (
            <div role="status" className="alert alert-success alert-soft py-2 text-sm" data-testid="failover-downs">
              ✓ {t("全部正常：没有节点被报告连不上", "All clear: no node is reported down")}
            </div>
          ) : (
            // 全都已经切到别的 IP（自动切换处理好了）用黄色，还有没切走的用红色
            <div role="alert" className={`alert py-3 text-sm ${downs.every((d) => d.moved) ? "alert-warning" : "alert-error"}`} data-testid="failover-downs">
              <div className="flex w-full flex-col gap-2">
                <p className="font-bold">
                  ⚠{" "}
                  {downs.every((d) => d.moved)
                    ? t(`有 ${downs.length} 个节点连不上，已经切到备用机，客人照常能用`, `${downs.length} node(s) down, already moved to a standby; customers are fine`)
                    : t(`有 ${downs.length} 个节点被报告连不上`, `${downs.length} node(s) reported down`)}
                </p>
                <ul className="flex flex-col gap-1">
                  {downs.map((d) => (
                    <li key={d.host} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-bold">{d.label}</span>
                      <span>
                        {d.sources.join(t("、", ", "))}
                        {t(" 说连不上", " report it down")}（{t("最早", "since ")}
                        {agoText(d.since, now, en)}）
                      </span>
                      {d.moved ? (
                        <span className="badge badge-sm bg-base-100 text-success">
                          {t("已切到", "moved to ")}
                          {nodeByIp.get(d.current) ?? d.current}
                        </span>
                      ) : d.all ? (
                        <span className="badge badge-sm bg-base-100 text-error">
                          {mode === "on" ? t("还没切走：原因看微信或日志", "not moved yet: see WeChat or the log") : t("需要手动切", "switch manually")}
                        </span>
                      ) : (
                        <span className="badge badge-sm bg-base-100 text-base-content/70">{t("只有一条线路报，先观察", "only one line so far, watching")}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>

      {"error" in prCfg && (
        <div role="alert" className="alert alert-error alert-soft mb-4">
          {prCfg.error}
        </div>
      )}
      {probeRows.length > 0 && (
        <div className="card mb-4 bg-base-100 shadow-sm" data-testid="probes">
          <div className="card-body gap-3 p-4">
            <h2 className="font-bold">{t("国内检测机", "Probes in China")}</h2>
            <p className="text-sm text-base-content/60">
              {t(
                "放在国内的电脑每 5 分钟连一遍各节点，连续 15 分钟连不上（同时国内网站和海外测速机都通）就发邮件「疑似被墙」，恢复了再发一封。超过 20 分钟没来报告，说明那台电脑关机、睡眠或者断网了。",
                "Computers in China check every node every 5 minutes. If a node stays unreachable for 15 minutes while domestic sites and overseas test servers work, you get a 'possible block' email, and another when it recovers. No report for 20 minutes means that computer is off, asleep or offline.",
              )}
            </p>
            {probeRows.map((p) => {
              const stale = !p.hb || now - p.hb.at > PROBE_STALE;
              return (
                <div key={p.name} className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 p-3" data-testid="probe">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{p.name}</span>
                    <span className={`badge badge-sm badge-soft ${stale ? "badge-error" : "badge-success"}`}>{stale ? t("没在报告", "silent") : t("在线", "online")}</span>
                  </div>
                  <span className={`text-sm ${p.hb?.detail?.includes("连不上") ? "font-bold text-error" : "text-base-content/60"}`}>
                    {p.hb ? `${p.hb.detail ?? ""}（${agoText(p.hb.at, now, en)}）` : t("还没来报告过：脚本装好、第一次运行后才会有", "Never reported; it shows up after the script first runs")}
                  </span>
                </div>
              );
            })}
            {probeEvents.length > 0 && (
              <div className="text-xs text-base-content/60">
                {t("最近：", "Recent: ")}
                {probeEvents.map((e, i) => (
                  <span key={i} className={`mr-3 ${e.action === "probe.down" ? "text-error" : "text-success"}`}>
                    {e.action === "probe.down" ? t("连不上", "down") : t("恢复", "up")} {e.target}（{e.admin_email.replace(/^检测机 /, "")}，{agoText(e.at, now, en)}）
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {"error" in sbCfg && (
        <div role="alert" className="alert alert-error alert-soft mb-4">
          {sbCfg.error}
        </div>
      )}
      {standbys.length > 0 && (
        <div className="card mb-4 bg-base-100 shadow-sm" data-testid="standbys">
          <div className="card-body gap-3 p-4">
            <h2 className="font-bold">{t("备用机", "Standby servers")}</h2>
            <p className="text-sm text-base-content/60">
              {t(
                "节点被墙时用它临时顶替：自动切换会自己切过来，也可以在下面那条域名后面点「切到备用机」。备用机每 15 秒来问一次「有没有域名指向我」，看到了就自己变成那个节点，不用登录服务器。把域名改回原 IP 或新机器后，它自己回到待命。一台备用机同时只能顶替一个节点。",
                "When a node is blocked, pick a standby in that record's New IP box and switch. Every 15s the standby asks whether a domain points at it and turns itself into that node (inbound and port forwarding), no login needed. Point the record elsewhere afterwards and the standby goes back to standing by. One standby can serve one node at a time.",
              )}
            </p>
            {standbyRows.map(({ s, r, st, report, ready, beat }) => (
              <div key={s.name} className="flex flex-col gap-1 rounded-box border border-base-300 p-3" data-testid="standby">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{s.name}</span>
                    {st ? <span className={`badge badge-sm ${st.badge}`}>{st.text}</span> : <span className="badge badge-sm badge-error badge-soft">{t("面板里没有这个节点", "not a panel node")}</span>}
                    {s.ip && <span className="font-mono text-sm">{s.ip}</span>}
                  </div>
                  <span className="text-sm">
                    {!r ? (
                      <span className="text-error">{t("先在面板里用这个名字加上备用机（地址填 IP）", "Add the standby to the panel under this name (address = IP)")}</span>
                    ) : "error" in r ? (
                      <span className="text-error">{r.error}</span>
                    ) : (
                      <>
                        <span className={r.role ? "font-bold text-warning" : "text-base-content/60"}>
                          {r.role ? t("现在在", "Now ") + roleText(r.role, en) : t("待命中（没有域名指向它）", "Standing by (no domain points at it)")}
                        </span>
                        {r.names.length > 0 && <span className="ml-2 text-base-content/60">← {r.names.join(t("、", ", "))}</span>}
                      </>
                    )}
                  </span>
                </div>
                {/* 备用机自己的回报（换角色时写进操作日志）：和「应该」对上了才算真的切好了 */}
                <div className="text-xs" data-testid="standby-ready" data-state={ready}>
                  {ready === "ready" && <span className="text-success">✓ {t("已就绪：备用机已经照这个做好了", "Ready: the standby has done this")}</span>}
                  {ready === "waiting" && <span className="text-warning">⏳ {t("等备用机来问（每 15 秒一次），页面会自动刷新", "Waiting for the standby to check in (every 15s); this page refreshes itself")}</span>}
                  {ready === "error" && <span className="text-error">✗ {t("备用机没切成功，看后面它报的原因，或者登录备用机看 journalctl -u standby-agent", "The standby failed to switch; see its report or run journalctl -u standby-agent on it")}</span>}
                  {ready === "unknown" && <span className="text-base-content/60">{t("还没收到过备用机的回报：遥控程序装好、第一次换角色后才会有", "No report from the standby yet; it reports after the agent is installed and first changes role")}</span>}
                  {report && (
                    <span className="ml-2 text-base-content/50">
                      {t("备用机上次报告：", "Its last report: ")}
                      {report.detail}（{agoText(report.at, now, en)}）
                    </span>
                  )}
                </div>
                {/* 遥控程序每 15 秒来问一次；超过 2 分钟没来，说明它停了或者连不上 portal，自动切换不会选这台 */}
                <div className="text-xs" data-testid="standby-beat" data-stale={beat === null || now - beat > STANDBY_STALE ? "1" : "0"}>
                  {beat === null ? (
                    <span className="text-error">
                      {t("还没来问过 portal：备用机上 systemctl status standby-agent 看遥控程序在不在跑", "Never checked in: run systemctl status standby-agent on the standby")}
                    </span>
                  ) : now - beat > STANDBY_STALE ? (
                    <span className="text-error">
                      {t(`上次来问：${agoText(beat, now)}。超过 2 分钟没来，自动切换不会选它；登录备用机看 systemctl status standby-agent`, `Last check-in: ${agoText(beat, now, true)}. Over 2 minutes, so auto-failover won't pick it; check systemctl status standby-agent on the standby`)}
                    </span>
                  ) : (
                    <span className="text-base-content/50">
                      {t("上次来问：", "Last check-in: ")}
                      {agoText(beat, now, en)}
                      {t("（每 15 秒一次，正常）", " (every 15s, OK)")}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <AutoRefresh active={standbyRows.some((x) => x.ready === "waiting")} />

      <div className="flex flex-col gap-4">
        {zones.map((z) => {
          const shown = z.records.filter(switchable);
          const hidden = z.records.length - shown.length;
          return (
            <div key={z.zone} className="card bg-base-100 shadow-sm" data-testid="dns-zone">
              <div className="card-body gap-3 p-4">
                <h2 className="font-bold">{z.zone}</h2>
                {z.error && (
                  <div role="alert" className="alert alert-error alert-soft text-sm">
                    {t("查 Cloudflare 出错：", "Cloudflare error: ")}
                    {z.error}
                  </div>
                )}
                {!z.error && shown.length === 0 && <p className="text-sm text-base-content/60">{t("这个域名下没有灰色云朵的 A 记录。", "No DNS-only A records in this domain.")}</p>}
                {shown.map((r) => {
                  const used = hostsUsing(r.name, hosts);
                  const node = nodeByIp.get(r.content);
                  return (
                    <div key={r.id} className="flex flex-col gap-2 rounded-box border border-base-300 p-3" data-testid="dns-record">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold">{r.name}</span>
                        <span className="text-sm">
                          → <span className="font-mono">{r.content}</span>
                          {node ? (
                            <span className={`badge badge-sm badge-soft ml-2 ${standbyIps.has(r.content) ? "badge-warning" : "badge-success"}`}>
                              {node}
                              {standbyIps.has(r.content) && t("（备用机）", " (standby)")}
                            </span>
                          ) : (
                            <span className="badge badge-sm badge-ghost ml-2">{t("不是面板里的节点", "not a panel node")}</span>
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-base-content/60">
                        <span className={r.ttl === 1 || r.ttl > 60 ? "text-warning" : ""}>
                          {t("缓存 ", "TTL ")}
                          {ttlText(r.ttl, en)}
                          {(r.ttl === 1 || r.ttl > 60) && t("（建议在 Cloudflare 改成 1 分钟，切换才快）", " (set it to 1 min in Cloudflare so switches are quick)")}
                        </span>
                        <span>
                          {used.length
                            ? t("订阅里的节点：", "Subscription node: ") + used.map((h) => `${h.remark}${h.disabled ? t("（停用）", " (disabled)") : ""}`).join(t("、", ", "))
                            : t("订阅里没有节点用它", "No subscription node uses it")}
                        </span>
                      </div>
                      <SwitchForm zone={z.zone} record={r.id} name={r.name} current={r.content} choices={choices.filter((c) => c.ip !== r.content)} />
                    </div>
                  );
                })}
                {hidden > 0 && <p className="text-xs text-base-content/50">{t(`另外 ${hidden} 条橙色云朵的记录不在这里改。`, `${hidden} proxied record(s) are not managed here.`)}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
