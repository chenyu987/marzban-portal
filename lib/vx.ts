// 微林（VX.link）监测的告警 WebHook：解析部分（纯逻辑，方便单元测试）。接收在 app/api/vx/[token]/route.ts。
//
// 微林后台每个监测（比如「东京-联通」，目标地址 节点域名:端口）加一条告警「丢包 (%) 大于 80」，通知方式 WebHook，
// 地址填 https://<portal>/api/vx/<口令>。口令是 Worker 的 secret VX_WEBHOOK（至少 24 位），微林没法加请求头，只能放在网址里。
//
// 微林发来的是表单（application/x-www-form-urlencoded），2026-11-19 实测：
//   创建告警时先发一次 action=ping（测地址通不通，回 200 就行）；恢复时发 status=wait（2026-11-20 首尔演练实测，values 是恢复后的丢包率）
//   告警：addr=x4n8.example.com:443  name=东京-联通  rule=Ping 平均值 大于 10 ms  status=happen  time=2026-11-19 04:07:38  values=225
// 监测名称要写成「城市-电信」「城市-联通」：横线后面是哪条线路，每条线路算自动切换的一个检测来源

export const VX_SOURCES = ["微林-电信", "微林-联通"] as const;
// 操作日志里的操作人
export const VX_ACTOR = "微林监测";
const LINES: Record<string, string> = { 电信: "微林-电信", 联通: "微林-联通", 移动: "微林-移动", telecom: "微林-电信", unicom: "微林-联通", mobile: "微林-移动" };

// 告警开始是 happen，恢复是 wait（2026-11-20 实测；11-19 用 webhook.site 试的那次没收到恢复，所以不完全靠它：
// 微林报的「连不上」仍然只在一段时间内算数，见 failover.ts 的 EVENT_TTL）。其余几个恢复的写法是兜底，认不出的只记日志、不改状态
const DOWN = new Set(["happen", "alert", "firing", "trigger", "triggered"]);
const UP = new Set(["wait", "recover", "recovered", "recovery", "resolve", "resolved", "ok", "normal", "restore", "restored"]);

export type VxAlert = {
  source: string;
  host: string;
  port: number | null;
  name: string;
  rule: string;
  status: "down" | "up" | "other";
  rawStatus: string;
  value: string;
  // 只有「丢包」规则的告警才拿来判断连不上；延迟规则（平均、最大）的告警只记日志
  loss: boolean;
};

export function parseVx(form: Record<string, string>): { ping: true } | { alert: VxAlert } | { error: string } {
  if ((form.action ?? "").trim() === "ping") return { ping: true };
  const name = (form.name ?? "").trim().slice(0, 60);
  const addr = (form.addr ?? "").trim().toLowerCase();
  if (!name || !addr) return { error: "没有 name 或 addr" };
  const m = /^([a-z0-9.-]{1,253})(?::(\d{1,5}))?$/.exec(addr);
  if (!m) return { error: `addr 不对：${addr.slice(0, 80)}` };
  const port = m[2] ? Number(m[2]) : null;
  if (port !== null && (port < 1 || port > 65535)) return { error: `addr 的端口不对：${addr.slice(0, 80)}` };
  const line = name.split(/[-－—]/).pop()!.trim().toLowerCase();
  const source = LINES[line];
  if (!source) return { error: `监测名称「${name}」后面要写 -电信 或 -联通，认不出是哪条线路` };
  const rawStatus = (form.status ?? "").trim().toLowerCase();
  const rule = (form.rule ?? "").trim().slice(0, 100);
  return {
    alert: {
      source,
      host: m[1],
      port,
      name,
      rule,
      status: DOWN.has(rawStatus) ? "down" : UP.has(rawStatus) ? "up" : "other",
      rawStatus: rawStatus.slice(0, 30),
      value: (form.values ?? form.value ?? "").trim().slice(0, 30),
      loss: rule.includes("丢包") || /loss/i.test(rule),
    },
  };
}

// 网址里的口令（VX_WEBHOOK）。没配或太短就当没开
export function vxToken(raw: string | undefined | null): string | null {
  const t = (raw ?? "").trim();
  return t.length >= 24 ? t : null;
}
