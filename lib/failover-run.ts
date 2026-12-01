// 被墙后自动切到备用机：执行部分。/api/probe 每次收到检测来源的报告后调用一次，按 lib/failover.ts 算出的结果切 DNS、推送。
// 不加表：来源状态、心跳在操作日志的原地更新行里（lib/log-row.ts），自动切换记成 dns.switch（操作人「自动切换」），
// 推送过的提醒记成 failover.notice（target 是去重用的 key，24 小时内同一个 key 不再推）
import { dnsZones } from "./cloudflare-dns";
import { switchDnsRecord } from "./dns-apply";
import { checkIPv4, inZone } from "./dns-switch";
import { db, env, nowSec } from "./env";
import { decodeState, EVENT_TTL, parseFailoverMode, PER_HOST_WINDOW, planFailover, splitStateTarget, type FailoverAction, type SourceState } from "./failover";
import { readLogRows } from "./log-row";
import { canSendMail, sendMail } from "./mail";
import { parseProbes } from "./probe";
import { sendPush } from "./push";
import { roleText } from "./standby";
import { lineState, standbyConfig, standbyIp, type LineState } from "./standby-state";
import { VX_ACTOR, VX_SOURCES, vxToken } from "./vx";
import { site } from "@/site.config";

export const AUTO_ACTOR = "自动切换";

export const failoverMode = () => parseFailoverMode((env() as unknown as { AUTO_FAILOVER?: string }).AUTO_FAILOVER);

async function tell(title: string, text: string) {
  const body = site.admin.url ? `${text}\n\n去后台：${site.admin.url}/admin/dns` : text;
  if (canSendMail() && site.contactEmail) await sendMail(site.contactEmail, title, body);
  await sendPush(title, body);
}

// 检测来源：国内检测机（PROBES，按心跳判断在不在线）+ 微林的电信、联通两条线路（配了 VX_WEBHOOK 时）。
// 微林只在出事时才来、恢复时也不来：没有心跳，当它一直在线；它报的「连不上」只在 EVENT_TTL 内算数（eventOnly）
export async function failoverSources(now: number): Promise<{ name: string; lastSeen: number | null; eventOnly?: boolean }[]> {
  const e = env() as unknown as { PROBES?: string; VX_WEBHOOK?: string };
  const pr = parseProbes(e.PROBES);
  const probes = "error" in pr ? [] : pr.probes;
  const beats = probes.length ? await readLogRows("probe.heartbeat") : new Map<string, { at: number }>();
  return [...probes.map((p) => ({ name: p.name, lastSeen: beats.get(p.name)?.at ?? null })), ...(vxToken(e.VX_WEBHOOK) ? VX_SOURCES.map((name) => ({ name, lastSeen: now, eventOnly: true })) : [])];
}

// 有没有哪个来源正说着某个地址连不上：备用机每 15 秒来问时先看这个，有才去判断（微林只在出事时来一次，之后要靠这里接着判断）
// 微林的行（操作人「微林监测」）过了 EVENT_TTL 就不算
export async function anyDown(): Promise<boolean> {
  return !!(await db()
    .prepare(`SELECT 1 FROM admin_logs WHERE action = 'probe.state' AND detail LIKE '{"down":true%' AND (admin_email != ? OR created_at > ?) LIMIT 1`)
    .bind(VX_ACTOR, nowSec() - EVENT_TTL)
    .first());
}

// 每个来源对每个地址的最新状态（操作日志 probe.state 那些行）
export async function readStates(): Promise<SourceState[]> {
  const states: SourceState[] = [];
  for (const [target, row] of await readLogRows("probe.state")) {
    const k = splitStateTarget(target);
    const s = k && decodeState(k.source, k.host, row.detail);
    if (s) states.push(s);
  }
  return states;
}

// 自动切换的锁：同一时间只让一个请求改 DNS。微林可能一下子来好几条告警、备用机每 15 秒来问一次，
// 几个请求同时按旧的 DNS 判断，就可能把两个节点切到同一台备用机上（备用机只能顶一个，两个都会断）。
// 不加表：锁是操作日志里一行 failover.lock，「60 秒内没有别的锁才插得进去」在一条 SQL 里做完，D1 一条语句是原子的。
// 用完删掉；万一请求中途挂了，60 秒后自动失效
const LOCK_TTL = 60;
async function tryLock(): Promise<number | null> {
  const now = nowSec();
  await db().prepare("DELETE FROM admin_logs WHERE action = 'failover.lock' AND created_at <= ?").bind(now - LOCK_TTL).run();
  const r = await db()
    .prepare(
      "INSERT INTO admin_logs (admin_id, admin_email, action, target, detail, ip, created_at) SELECT NULL, ?, 'failover.lock', NULL, NULL, 'local', ? WHERE NOT EXISTS (SELECT 1 FROM admin_logs WHERE action = 'failover.lock' AND created_at > ?)",
    )
    .bind(AUTO_ACTOR, now, now - LOCK_TTL)
    .run();
  return r.meta.changes === 1 ? Number(r.meta.last_row_id) : null;
}
const releaseLock = (id: number) => db().prepare("DELETE FROM admin_logs WHERE id = ? AND action = 'failover.lock'").bind(id).run();

export async function runFailover(state: LineState): Promise<void> {
  if (failoverMode() === "off") return;
  const actions = await planNow(state);
  if (!actions.some((a) => a.kind === "switch")) {
    for (const a of actions) await apply(a);
    return;
  }
  // 要改 DNS：先拿锁，拿到以后按最新的 DNS 重新算一遍再切（拿锁之前那次算的可能已经过时了）。拿不到说明别的请求正在切，下次再看
  const lock = await tryLock();
  if (lock === null) return;
  try {
    for (const a of await planNow(await lineState())) await apply(a);
  } finally {
    await releaseLock(lock);
  }
}

// 最近 24 小时改过的域名（不管是自动切还是后台手动切）：recent 是自动切的（算进限速）；
// lastSwitch 是每个域名最后一次改 IP 的时间，改之前的「连不上」作废（判断和后台「域名」页都用）
export async function switchHistory(now: number): Promise<{ recent: { host: string; at: number }[]; lastSwitch: Record<string, number> }> {
  const { results } = await db()
    .prepare("SELECT target, admin_email, created_at AS at FROM admin_logs WHERE action = 'dns.switch' AND created_at > ?")
    .bind(now - PER_HOST_WINDOW)
    .all<{ target: string | null; admin_email: string; at: number }>();
  const recent = results.filter((r) => r.target && r.admin_email === AUTO_ACTOR).map((r) => ({ host: r.target!.toLowerCase(), at: r.at }));
  const lastSwitch: Record<string, number> = {};
  for (const r of results) if (r.target) lastSwitch[r.target.toLowerCase()] = Math.max(lastSwitch[r.target.toLowerCase()] ?? 0, r.at);
  return { recent, lastSwitch };
}

async function planNow(state: LineState): Promise<FailoverAction[]> {
  const mode = failoverMode();
  const now = nowSec();

  const sources = await failoverSources(now);

  const states = await readStates();

  const sb = standbyConfig();
  const sbBeats = await readLogRows("standby.heartbeat");
  const standbys = ("error" in sb ? [] : sb.standbys).map((s) => ({ name: s.name, ip: standbyIp(s.name, state.nodes), lastSeen: sbBeats.get(s.name)?.at ?? null }));

  const { recent, lastSwitch } = await switchHistory(now);

  const nodeNames: Record<string, string> = {};
  for (const n of state.nodes) if ("ip" in checkIPv4(n.address)) nodeNames[n.address] = n.name;

  return planFailover({ now, mode, sources, states, records: state.records, hosts: state.hosts, inbounds: state.inbounds, standbys, recent, lastSwitch, nodeNames });
}

// 同一个 key 在 window 秒内只推一次。「没推过才记一行」在一条 SQL 里做完，几个请求同时来也只有一个推得出去
export async function notifyOnce(key: string, title: string, text: string, window = 24 * 3600): Promise<void> {
  const now = nowSec();
  const r = await db()
    .prepare(
      "INSERT INTO admin_logs (admin_id, admin_email, action, target, detail, ip, created_at) SELECT NULL, ?, 'failover.notice', ?, ?, 'local', ? WHERE NOT EXISTS (SELECT 1 FROM admin_logs WHERE action = 'failover.notice' AND target = ? AND created_at > ?)",
    )
    .bind(AUTO_ACTOR, key, title, now, key, now - window)
    .run();
  if (r.meta.changes === 1) await tell(title, text);
}

async function apply(a: FailoverAction) {
  if (a.kind === "notice") return notifyOnce(a.key, a.title, a.text);

  const cfg = dnsZones();
  const zone = "error" in cfg ? undefined : cfg.zones.find((z) => inZone(a.record.name, z.zone));
  const why = `${a.sources.join("、")} 都连不上`;
  let msg: { title: string; text: string };
  if (!zone)
    msg = {
      title: `【请手动处理】${a.label}自动切换失败`,
      text: `发生了什么：${why} ${a.label}，但找不到 ${a.record.name} 所在的域名配置（DNS_ZONES），没有切。\n\n要做什么：去后台「域名」页手动点「切到备用机」。`,
    };
  else {
    try {
      const r = await switchDnsRecord(zone, a.record.id, a.ip, { id: null, email: AUTO_ACTOR }, { expect: a.from, note: why });
      // 同一时间另一个请求（另一台备用机来问、检测机来报）已经切过去了：不算失败
      if ("error" in r && (r.error === "same" || (r.error === "changed" && r.detail === a.ip))) return;
      if ("error" in r)
        msg = {
          title: r.error === "changed" ? `【请留意】${a.label}刚被改过，没有自动切` : `【请手动处理】${a.label}自动切换失败`,
          text:
            r.error === "changed"
              ? `发生了什么：${why} ${a.label}，准备自动切的时候发现 ${a.record.name} 刚刚已经被改成 ${r.detail}（有人手动改了），所以没有再切。\n\n要做什么：用客户端确认一下现在这个节点能用。`
              : `发生了什么：${why} ${a.label}，但没能切到 ${a.standby}：${r.detail ?? r.error}。\n\n要做什么：去后台「域名」页手动切。`,
        };
      else
        msg = {
          title: `【已自动切换】${a.label} → ${a.standby}`,
          text: `发生了什么：${why} ${a.label}（${a.record.name} → ${a.from}），已经自动把域名改到备用机 ${a.standby}（${a.ip}），它会在 30 秒内${roleText(a.role)}。客人不用更新订阅，几分钟内陆续连上。\n\n要做什么：现在不急。之后给 ${a.label} 换 IP 或开新机器，好了以后在后台「域名」页把 ${a.record.name} 改到新 IP，备用机会自动回到待命（切回来要人工）。`,
        };
    } catch (e) {
      msg = {
        title: `【请手动处理】${a.label}自动切换失败`,
        text: `发生了什么：${why} ${a.label}，但改 DNS 出错：${e instanceof Error ? e.message : String(e)}。\n\n要做什么：去后台「域名」页手动点「切到备用机」。`,
      };
    }
  }
  // 没切成的下一轮还会再试；提醒按 key 去重，免得每隔几分钟推一次
  if (!msg.title.startsWith("【已自动切换】")) return notifyOnce(`fail|${a.record.name.toLowerCase()}|${a.from}`, msg.title, msg.text);
  await tell(msg.title, msg.text);
}
