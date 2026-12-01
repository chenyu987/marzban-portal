// 被墙后自动切到备用机：判断部分（纯逻辑，不碰网络，方便单元测试）。执行在 lib/failover-run.ts。
//
// 检测来源（现在是国内检测机 PROBES，以后可以加微林告警）对每个节点域名报「连不上 / 能连」，
// 每个来源每个域名的最新状态存一行（操作日志 probe.state，原地更新）。每次有来源来报告时，
// 按下面的规则算一遍：所有来源都说某个域名现在指向的 IP 连不上、持续够久、有空闲备用机，就切。
// 开关是 Worker 变量 AUTO_FAILOVER：off（默认，不判断）/ notify（只推送「会怎么切」）/ on（真切）

import { switchable, type DnsRecord } from "./dns-switch";
import { roleFor, type StandbyRole } from "./standby";

export type FailoverMode = "off" | "notify" | "on";
export const parseFailoverMode = (raw: string | undefined | null): FailoverMode => {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "on" || v === "notify" ? v : "off";
};

// 所有来源都连不上多久才切（检测机自己已经要连续 15 分钟连不上才报，这里再保底一次，给以后接的其他来源用）
export const MIN_DOWN = 15 * 60;
// 来源多久没报告算离线（和 PROBE_STALE 一样）
export const SOURCE_STALE = 20 * 60;
// 备用机多久没来问算离线（遥控程序 15 秒问一次）
export const STANDBY_STALE = 2 * 60;
// 同一个节点多久内最多自动切一次；全部节点 1 小时内最多切几次
export const PER_HOST_WINDOW = 24 * 3600;
export const GLOBAL_WINDOW = 3600;
export const GLOBAL_MAX = 2;
// 切到备用机多久以后检测还是不通，就提醒「备用机可能也不通」
export const STUCK_AFTER = 30 * 60;
// 恢复通知靠不住的来源（微林：告警开始发 happen、恢复发 wait，但 11-19 有一次恢复没收到）报的「连不上」多久内算数。
// 过了就当它已经好了：不然抖一下就一直记着连不上，过几天另一条线路也抖一下就会误切
export const EVENT_TTL = 20 * 60;

// 一个来源对一个地址（节点域名，或者备用机的 IP）的最新状态
export type SourceState = { source: string; host: string; down: boolean; ip: string | null; since: number };

// 存进操作日志 detail 的格式：{"down":true,"ip":"...","since":123}
export function encodeState(s: Pick<SourceState, "down" | "ip" | "since">): string {
  return JSON.stringify({ down: s.down, ip: s.ip, since: s.since });
}
export function decodeState(source: string, host: string, detail: string | null): SourceState | null {
  if (!detail) return null;
  try {
    const v = JSON.parse(detail) as { down?: unknown; ip?: unknown; since?: unknown };
    if (typeof v.down !== "boolean") return null;
    return { source, host, down: v.down, ip: typeof v.ip === "string" ? v.ip : null, since: typeof v.since === "number" ? v.since : 0 };
  } catch {
    return null;
  }
}
// 操作日志的 target：来源｜地址
export const stateTarget = (source: string, host: string) => `${source}｜${host.toLowerCase()}`;
export function splitStateTarget(target: string): { source: string; host: string } | null {
  const i = target.lastIndexOf("｜");
  return i > 0 ? { source: target.slice(0, i), host: target.slice(i + 1) } : null;
}

// 现在还算数的「连不上」（后台「域名」页列出来）：会报恢复的来源一直算到它报恢复；只报不恢复的过了 EVENT_TTL 就不算
export function activeDowns(states: SourceState[], sources: { name: string; eventOnly?: boolean }[], now: number): SourceState[] {
  return states
    .filter((s) => {
      const src = sources.find((x) => x.name === s.source);
      return s.down && !!src && (!src.eventOnly || now - s.since <= EVENT_TTL);
    })
    .sort((a, b) => b.since - a.since);
}

type HostLike = { address: string; port?: number | null; is_disabled?: boolean };
type InboundLike = { tag: string; port: number | string };

export type FailoverInput = {
  now: number;
  mode: FailoverMode;
  // eventOnly：只在出事时来报一次、恢复时不报的来源（微林）。它的「连不上」只在 EVENT_TTL 内算数
  sources: { name: string; lastSeen: number | null; eventOnly?: boolean }[];
  states: SourceState[];
  records: DnsRecord[];
  hosts: Record<string, HostLike[]>;
  inbounds: InboundLike[];
  standbys: { name: string; ip: string | null; lastSeen: number | null }[];
  // 最近 24 小时的自动切换（域名、时间）
  recent: { host: string; at: number }[];
  // 每个域名最后一次被改 IP 的时间（自动或手动）。改之前的「连不上」不算：比如演练或修好以后手动切回原 IP，
  // 旧报告说的正好也是这个 IP，不作废的话会以为它又连不上了（2026-11-20 大阪演练切回时发现）。没有就是没改过
  lastSwitch?: Record<string, number>;
  // IP → 面板里的节点名，推送里写人能看懂的名字
  nodeNames: Record<string, string>;
};

export type FailoverAction =
  | { kind: "switch"; record: DnsRecord; from: string; standby: string; ip: string; role: StandbyRole; sources: string[]; label: string }
  // key 用来去重：同一个 key 24 小时内只推一次
  | { kind: "notice"; key: string; title: string; text: string };

const inUse = (name: string, hosts: Record<string, HostLike[]>) =>
  Object.values(hosts).some((list) => list.some((h) => !h.is_disabled && h.address.trim().toLowerCase() === name));

export function planFailover(input: FailoverInput): FailoverAction[] {
  const { now, mode, sources, states, hosts, inbounds, standbys, nodeNames } = input;
  if (mode === "off" || sources.length < 2) return [];
  const out: FailoverAction[] = [];
  let records = input.records;
  const recent = [...input.recent];
  const standbyIps = new Set(standbys.map((s) => s.ip).filter((x): x is string => !!x));
  const stateOf = (source: string, host: string) => states.find((s) => s.source === source && s.host === host.toLowerCase());
  const online = (lastSeen: number | null, stale: number) => lastSeen !== null && now - lastSeen <= stale;
  // 这个来源现在说这个地址连不上（ip 给了就要求说的是这个 IP；只报不恢复的来源，过了 EVENT_TTL 就不算）
  const isDown = (src: FailoverInput["sources"][number], host: string, ip?: string) => {
    const st = stateOf(src.name, host);
    return !!st && st.down && (ip === undefined || st.ip === ip) && (!src.eventOnly || now - st.since <= EVENT_TTL);
  };
  // 离线的来源（20 分钟没报告，比如家里电脑关机了）不投票：在线的至少两个、而且全都说连不上才算。
  // 不然一台检测机关机，自动切换就永远不会动
  const voters = sources.filter((src) => online(src.lastSeen, SOURCE_STALE));
  const allDown = (host: string, ip?: string) => voters.length >= 2 && voters.every((src) => isDown(src, host, ip));

  for (const r of input.records) {
    if (!switchable(r)) continue;
    const name = r.name.toLowerCase();
    if (!inUse(name, hosts)) continue;
    const cur = records.find((x) => x.id === r.id)?.content ?? r.content;
    const label = nodeNames[cur] ?? name;

    // 已经在备用机上
    if (standbyIps.has(cur)) {
      // 所有来源都说备用机的 IP 也连不上（微林的监测跟着域名走，切过去以后测的就是备用机）
      if (allDown(name, cur)) {
        out.push({
          kind: "notice",
          key: `standby-down|${name}|${cur}`,
          title: `【请手动处理】备用机也连不上（${name}）`,
          text: `发生了什么：${name} 已经切到备用机 ${label}（${cur}），但 ${voters.map((s) => s.name).join("、")} 都说备用机也连不上，备用机可能也被墙了。\n\n要做什么：不会再自动切了。请在后台「域名」页把 ${name} 改到别的能用的 IP（换 IP 或开新机器，见 ip-change.md）。`,
        });
        continue;
      }
      // 会报恢复的来源（国内检测机）：切过去一阵子了还是没报恢复，提醒一次
      const last = recent.filter((x) => x.host === name).reduce((m, x) => Math.max(m, x.at), 0);
      if (allDown(name) && last && now - last >= STUCK_AFTER && sources.every((src) => (stateOf(src.name, name)?.since ?? now) <= last))
        out.push({
          kind: "notice",
          key: `stuck|${name}|${cur}`,
          title: `【请留意】切到备用机后还没恢复（${name}）`,
          text: `发生了什么：${name} 自动切到 ${label} 已经 ${Math.round((now - last) / 60)} 分钟，检测机还是没报恢复，备用机可能也连不上。\n\n要做什么：用客户端试一下这个节点。连不上的话，在后台「域名」页把 ${name} 改到别的能用的 IP。`,
        });
      continue;
    }

    const switchedAt = input.lastSwitch?.[name] ?? 0;
    const down = voters.filter((src) => isDown(src, name, cur) && stateOf(src.name, name)!.since >= switchedAt);
    if (down.length === 0) continue;
    if (voters.length < 2) {
      const off = sources.filter((src) => !voters.includes(src));
      out.push({
        kind: "notice",
        key: `offline|${name}|${cur}`,
        title: `【请留意】${label}可能连不上（检测来源不够，没自动切）`,
        text: `发生了什么：${down.map((s) => s.name).join("、")} 说 ${label}（${name}）连不上。\n\n为什么没自动切：${off.map((s) => s.name).join("、")} 超过 20 分钟没报告，在线的检测来源不到两个，没法确认。\n\n要做什么：用客户端试一下 ${label}。确实连不上的话，去后台「域名」页点「切到备用机」。`,
      });
      continue;
    }
    // 只有一部分在线来源说连不上：多半只是某条线路的问题，不切也不推（每个来源自己的「疑似被墙」照常发）
    if (down.length < voters.length) continue;
    // 会报恢复的来源要大家都连不上满 15 分钟；只报不恢复的（微林）没法知道还在不在持续，收到就算（EVENT_TTL 内）
    const waiting = down.filter((src) => !src.eventOnly);
    if (waiting.length && now - Math.max(...waiting.map((src) => stateOf(src.name, name)!.since || now)) < MIN_DOWN) continue;

    const why = `${down.map((s) => s.name).join("、")} 都连不上 ${label}（${name} → ${cur}）`;
    if (recent.some((x) => x.host === name && now - x.at < PER_HOST_WINDOW)) {
      out.push({
        kind: "notice",
        key: `limit|${name}|${cur}`,
        title: `【请手动处理】${label}又连不上（今天已自动切过一次）`,
        text: `发生了什么：${why}。\n\n为什么没自动切：这个节点 24 小时内已经自动切过一次，为了防止来回误切，这次不再自动切。\n\n要做什么：用客户端试一下 ${label}。确实连不上的话，去后台「域名」页点「切到备用机」，或者改到新 IP。`,
      });
      continue;
    }
    if (recent.filter((x) => now - x.at < GLOBAL_WINDOW).length >= GLOBAL_MAX) {
      out.push({
        kind: "notice",
        key: `global|${name}|${cur}`,
        title: `【请手动处理】${label}连不上（1 小时内已切 ${GLOBAL_MAX} 次，暂停自动切）`,
        text: `发生了什么：${why}。\n\n为什么没自动切：1 小时内已经自动切了 ${GLOBAL_MAX} 个节点，一下子坏这么多不太正常（可能是检测本身出了问题），先暂停自动切。\n\n要做什么：用客户端试一下这几个节点。确实连不上的，去后台「域名」页手动切。`,
      });
      continue;
    }

    // 挑备用机：在线、待命、检测来源没都说连不上它
    let pick: { name: string; ip: string; role: StandbyRole } | null = null;
    for (const sb of standbys) {
      if (!sb.ip || !online(sb.lastSeen, STANDBY_STALE)) continue;
      const now_ = roleFor(sb.ip, records, hosts, inbounds);
      if ("error" in now_ || now_.names.length) continue;
      if (allDown(sb.ip)) continue;
      const after = roleFor(
        sb.ip,
        records.map((x) => (x.id === r.id ? { ...x, content: sb.ip! } : x)),
        hosts,
        inbounds,
      );
      if ("error" in after || !after.role) continue;
      pick = { name: sb.name, ip: sb.ip, role: after.role };
      break;
    }
    if (!pick) {
      out.push({
        kind: "notice",
        key: `nostandby|${name}|${cur}`,
        title: `【请手动处理】${label}连不上，没有空闲备用机`,
        text: `发生了什么：${why}。\n\n为什么没自动切：没有在线、空着、能连上的备用机（可能已经在顶替别的节点）。\n\n要做什么：给 ${label} 换 IP 或开新机器（见 ip-change.md），好了以后在后台「域名」页把 ${name} 改到新 IP。`,
      });
      continue;
    }
    if (mode === "notify") {
      out.push({
        kind: "notice",
        key: `dry|${name}|${cur}`,
        title: `【只提醒】${label}连不上，开了自动切换会切到${pick.name}`,
        text: `发生了什么：${why}。\n\n自动切换现在是「只提醒」（AUTO_FAILOVER=notify），没有改 DNS。如果是「开」，现在会把 ${name} 从 ${cur} 切到 ${pick.name}（${pick.ip}）。\n\n要做什么：用客户端试一下 ${label}。确实连不上的话，去后台「域名」页点「切到备用机」。`,
      });
      continue;
    }
    out.push({ kind: "switch", record: r, from: cur, standby: pick.name, ip: pick.ip, role: pick.role, sources: down.map((s) => s.name), label });
    // 这一轮后面的判断按「已经切过去」算：这台备用机不再空闲，也算进限速
    records = records.map((x) => (x.id === r.id ? { ...x, content: pick!.ip } : x));
    recent.push({ host: name, at: now });
  }
  return out;
}
