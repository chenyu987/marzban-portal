// 微林（VX.link）监测数据：后台「节点」页每张卡片右下角显示的电信 / 联通延迟、丢包和最近 24 小时可用性。
// 纯逻辑（方便单元测试）。取数据在 lib/vx-mcp.ts，存快照在 lib/vx-store.ts（定时任务每 5 分钟一次），显示在 app/admin/nodes/page.tsx。
//
// 数据来自微林 MCP 的 vxping_list_monitors（2026-11-21 实测），每个监测一项，用到的字段：
//   id、name（「东京-电信」，横线后面是线路）、destination（x.example.com:443 或 IP:端口）、kind（cname / ip）、
//   cname_ips（域名现在解析到的 IP，JSON 字符串 {"v4":[...],"v6":[]}）、avg（毫秒）、lost（丢包 %）、status（ok）、
//   uptime_24h：{ layer: ["green","blue",...] 24 个小时, text: ["2026-11-20 05:23:49 可用性：高", ...] }，时间是北京时间
// 节点卡片按 IP 对监测：监测的域名解析到的 IP（或者监测地址本身就是 IP）等于 Marzban 节点地址，就算这个节点的

export type VxLevel = "ok" | "warn" | "bad" | "none";

export type VxMon = {
  id: number;
  name: string;
  // 横线前面的名字（「加速大阪」），对不上节点的监测按它分组
  group: string;
  // 横线后面的线路（电信 / 联通 / 移动），认不出就是整个名字
  line: string;
  host: string;
  port: number | null;
  ips: string[];
  avg: number | null;
  lost: number | null;
  ok: boolean;
  // 最近 24 小时每小时一个字母：g 高、b 中、y 低、r 无、n 没数据（和微林的绿、蓝、黄、红、灰一样）
  up: string;
  // 每个小时的时间（「11-20 05:23」），鼠标放上去显示
  upAt: string[];
};

export type VxSnapshot = {
  // 最后一次去取的时间；okAt 是最后一次取成功的时间（取失败时保留上一次的数据，error 写原因）
  at: number;
  okAt: number | null;
  error: string | null;
  monitors: VxMon[];
};

const LINE_ORDER = ["电信", "联通", "移动"];
const COLORS: Record<string, string> = { green: "g", blue: "b", yellow: "y", orange: "y", red: "r" };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(+v) ? +v : null);
const isIPv4 = (s: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);

function ipsOf(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const v = JSON.parse(raw) as { v4?: unknown };
    return Array.isArray(v.v4) ? v.v4.filter((x): x is string => typeof x === "string" && isIPv4(x)) : [];
  } catch {
    return [];
  }
}

// vxping_list_monitors 的结果 → 只留节点页要用的几项（存进 settings，22 个监测几 KB）
export function parseMonitors(raw: unknown): VxMon[] {
  if (!Array.isArray(raw)) return [];
  const out: VxMon[] = [];
  for (const m of raw as Record<string, unknown>[]) {
    if (!m || typeof m !== "object") continue;
    const id = num(m.id);
    const name = typeof m.name === "string" ? m.name.trim().slice(0, 60) : "";
    const dest = typeof m.destination === "string" ? m.destination.trim().toLowerCase() : "";
    const d = /^([a-z0-9.-]{1,253})(?::(\d{1,5}))?$/.exec(dest);
    if (id === null || !name || !d) continue;
    const parts = name.split(/[-－—]/);
    const tail = parts.length > 1 ? parts.pop()!.trim() : "";
    const line = LINE_ORDER.includes(tail) ? tail : name;
    const group = LINE_ORDER.includes(tail) ? parts.join("-").trim() || name : name;
    const host = d[1];
    const ips = isIPv4(host) ? [host] : ipsOf(m.cname_ips);
    const u = (m.uptime_24h ?? {}) as { layer?: unknown; text?: unknown };
    const layer = Array.isArray(u.layer) ? u.layer.slice(-24) : [];
    const text = Array.isArray(u.text) ? u.text.slice(-24) : [];
    out.push({
      id,
      name,
      group,
      line,
      host,
      port: d[2] ? Number(d[2]) : null,
      ips,
      avg: num(m.avg),
      lost: num(m.lost),
      ok: m.status === "ok",
      up: layer.map((c) => COLORS[String(c)] ?? "n").join(""),
      upAt: text.map((t) => /(\d{2}-\d{2} \d{2}:\d{2})/.exec(String(t))?.[1] ?? ""),
    });
  }
  return out;
}

export function parseSnapshot(raw: string | null): VxSnapshot | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as VxSnapshot;
    return v && typeof v.at === "number" && Array.isArray(v.monitors) ? v : null;
  } catch {
    return null;
  }
}

// 丢包 5% 以内绿、15% 以内黄、更多红；监测停了或没数据灰
export function lossLevel(m: Pick<VxMon, "ok" | "lost" | "avg">): VxLevel {
  if (!m.ok || m.lost === null) return "none";
  return m.lost <= 5 ? "ok" : m.lost <= 15 ? "warn" : "bad";
}

const lineRank = (l: string) => {
  const i = LINE_ORDER.indexOf(l);
  return i < 0 ? LINE_ORDER.length : i;
};
const byLine = (a: VxMon, b: VxMon) => lineRank(a.line) - lineRank(b.line) || a.id - b.id;

// 每个节点的监测（按 IP 对，电信、联通、移动排好）；对不上任何节点的按名字分组（加速线路、备用机没进 Marzban 的等等）
export function matchNodes(monitors: VxMon[], nodes: { id: number; address: string }[]) {
  const byNode = new Map<number, VxMon[]>();
  const used = new Set<number>();
  for (const n of nodes) {
    const addr = n.address.trim().toLowerCase();
    const mine = monitors.filter((m) => m.ips.includes(addr) || m.host === addr).sort(byLine);
    if (mine.length) byNode.set(n.id, mine);
    for (const m of mine) used.add(m.id);
  }
  const groups = new Map<string, VxMon[]>();
  for (const m of monitors) if (!used.has(m.id)) groups.set(m.group, [...(groups.get(m.group) ?? []), m]);
  const others = [...groups.entries()].map(([group, mons]) => ({ group, mons: mons.sort(byLine) })).sort((a, b) => Math.min(...a.mons.map((m) => m.id)) - Math.min(...b.mons.map((m) => m.id)));
  return { byNode, others };
}

// 几条线路的 24 小时合成一排：每个小时取最差的那条。r 无 > y 低 > b 中 > g 高 > n 没数据
const RANK: Record<string, number> = { n: 0, g: 1, b: 2, y: 3, r: 4 };
export function mergeUptime(mons: Pick<VxMon, "up" | "upAt" | "line">[]): { c: string; at: string; detail: string }[] {
  const len = Math.max(0, ...mons.map((m) => m.up.length));
  const word: Record<string, string> = { g: "高", b: "中", y: "低", r: "无", n: "没数据" };
  const out: { c: string; at: string; detail: string }[] = [];
  for (let i = 0; i < len; i++) {
    // 各条线路长度不一样时右对齐（最后一格都是最近这个小时）
    const cells = mons.map((m) => ({ line: m.line, c: m.up[m.up.length - len + i] ?? "n", at: m.upAt[m.upAt.length - len + i] ?? "" }));
    const c = cells.reduce((w, x) => (RANK[x.c] > RANK[w] ? x.c : w), "n");
    out.push({ c, at: cells.find((x) => x.at)?.at ?? "", detail: cells.map((x) => `${x.line} ${word[x.c] ?? "没数据"}`).join(" / ") });
  }
  return out;
}

// 快照多久没更新算旧：定时任务 5 分钟一次，连着三次没取到就提醒
export const VX_STALE = 20 * 60;

// 「3 分钟前」「1 小时 5 分钟前」（节点页标题旁边写数据是什么时候的）
export function agoText(at: number, now: number, lang: "zh" | "en" = "zh"): string {
  const min = Math.max(0, Math.floor((now - at) / 60));
  const en = lang === "en";
  if (min < 1) return en ? "just now" : "刚刚";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (en) return `${h ? `${h} h ` : ""}${h && !m ? "" : `${m} min `}ago`;
  return `${h ? `${h} 小时 ` : ""}${h && !m ? "" : `${m} 分钟`}前`.replace(" 前", "前");
}

// 节点页上线路的英文名
export const LINE_EN: Record<string, string> = { 电信: "Telecom", 联通: "Unicom", 移动: "Mobile" };

// ---- 监测图表（节点页点线路标签弹出来的那个）----
// 微林 MCP 的 vxping_chart（参数 id、rt），2026-11-21 实测回的是
//   { avg: ["data1", 476, 546, ...], lost: ["data1", 22, ...], max: ["data3", ...], min: ["data2", ...], time: ["11-21 20:43", ...] }
// 每条曲线第一个是标签（画图库用的），后面才是数；time 没有标签，比曲线少一个。时间是北京时间
// rt：0 = 3 小时、1 = 12 小时、2 = 1 天、3 = 7 天、4 = 30 天、5 = 90 天
export const VX_RANGES = [
  { rt: 0, zh: "3小时", en: "3H" },
  { rt: 1, zh: "12小时", en: "12H" },
  { rt: 2, zh: "1天", en: "24H" },
  { rt: 3, zh: "7天", en: "7D" },
  { rt: 4, zh: "30天", en: "30D" },
  { rt: 5, zh: "90天", en: "90D" },
] as const;
export const isVxRange = (rt: unknown): rt is number => typeof rt === "number" && Number.isInteger(rt) && rt >= 0 && rt <= 5;

export type VxChart = { time: string[]; avg: (number | null)[]; min: (number | null)[]; max: (number | null)[]; lost: (number | null)[] };

export function parseChart(raw: unknown): VxChart | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.time)) return null;
  const time = r.time.map((t) => String(t ?? "").slice(0, 20));
  const n = time.length;
  // 去掉开头的标签，按时间点个数对齐（多了截掉开头的，少了前面补空）
  const series = (v: unknown) => {
    const a = (Array.isArray(v) ? v : []).filter((x, i) => !(i === 0 && typeof x === "string" && !Number.isFinite(+x))).map(num);
    const cut = a.slice(Math.max(0, a.length - n));
    return [...Array<null>(n - cut.length).fill(null), ...cut];
  };
  return { time, avg: series(r.avg), min: series(r.min), max: series(r.max), lost: series(r.lost) };
}

// 画图时纵轴的上限：取最大值往上凑一个好看的整数（100、250、500、1000、2500…）
export function niceMax(values: (number | null)[], floor = 10): number {
  const m = Math.max(floor, ...values.filter((v): v is number => v !== null));
  const p = 10 ** Math.floor(Math.log10(m));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= m) return k * p;
  return 10 * p;
}
