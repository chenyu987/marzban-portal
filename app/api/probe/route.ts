// 国内检测机（ops/scripts/block-probe.py）每 5 分钟来一次：带上这段时间的变化（某个节点连不上了 / 恢复了），
// 这里发邮件、记操作日志，再把现在要检测的地址列表回给它。带 Authorization: Bearer <token>，对不上一律 404。
// 「最后一次来报告的时间」记在操作日志里每台检测机一行（action = probe.heartbeat，原地更新，日志页不显示）；
// 每台检测机对每个地址的最新状态也各记一行（probe.state），自动切换（lib/failover-run.ts）按它判断
import { logAdmin } from "@/lib/admin";
import { env, nowSec } from "@/lib/env";
import { encodeState, stateTarget } from "@/lib/failover";
import { failoverMode, runFailover } from "@/lib/failover-run";
import { upsertLogRow } from "@/lib/log-row";
import { sendAdminMail } from "@/lib/mail";
import { sendPush } from "@/lib/push";
import { parseEvents, parseProbes, probeMail, probeTargets, standbyTargets } from "@/lib/probe";
import { findStandby } from "@/lib/standby";
import { lineState, standbyConfig, standbyIp, type LineState } from "@/lib/standby-state";
import { site } from "@/site.config";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

export async function POST(req: Request) {
  const cfg = parseProbes((env() as unknown as { PROBES?: string }).PROBES);
  if ("error" in cfg || cfg.probes.length === 0) return notFound();
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();
  const me = findStandby(cfg.probes, token);
  if (!me) return notFound();

  let body: { events?: unknown; note?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    // 没带 body 也行
  }
  const events = parseEvents(body.events);
  if (!events) return Response.json({ error: "events 格式不对" }, { status: 400 });
  const now = nowSec();
  const note = typeof body.note === "string" ? body.note.slice(0, 200) : "";
  const actor = `检测机 ${me.name}`;

  // 心跳：每台检测机一行，原地更新时间和最近一次的情况
  await upsertLogRow(actor, "probe.heartbeat", me.name, note || null);

  // DNS、Host 现取一次：记状态时要知道域名现在指向哪个 IP；回给检测机的列表、自动切换也要用
  let state: LineState | null = null;
  let stateError = "";
  try {
    state = await lineState();
  } catch (e) {
    stateError = e instanceof Error ? e.message : String(e);
  }

  if (events.length) {
    for (const e of events) {
      await logAdmin({ id: null, email: actor }, e.state === "down" ? "probe.down" : "probe.up", e.label, `${e.host}:${e.port}${e.detail ? `｜${e.detail}` : ""}`);
      // 地址本身是 IP（备用机的 22）就记它；域名就记它现在指向的 IP，查不到记 null（自动切换不认 null）
      const ip = /^[\d.]+$/.test(e.host) ? e.host : (state?.records.find((r) => r.name.toLowerCase() === e.host)?.content ?? null);
      await upsertLogRow(actor, "probe.state", stateTarget(me.name, e.host), encodeState({ down: e.state === "down", ip, since: Math.min(e.since || now, now) }));
    }
    const mail = probeMail(me.name, events, now, site.admin.url ?? null);
    // 单条来源的「疑似被墙 / 已恢复」：开了自动切换（notify / on）时只记日志，不发邮件也不推微信。
    // 所有来源都报时，自动切换会自己发「已自动切换 / 只提醒 / 请手动处理」；单条线路常因拥堵误报
    // （晚高峰某条线路常报 50～65% 丢包，一条一封会把管理员邮箱刷屏）。没开自动切换时没人替管理员判断，照旧每条都发
    // 发的话同时推到微信（Server酱，没配就不推）：被墙往往在晚上，邮件不一定马上看到
    if (mail && failoverMode() === "off") {
      await sendAdminMail(mail.subject, mail.text);
      await sendPush(mail.subject, mail.text);
    }
  }

  // 查不到就让检测机继续用上次的列表。还是回 200：上面的变化已经收到、邮件已经发了，检测机不用重发
  if (!state) return Response.json({ error: `查询失败：${stateError}`, interval: 300 });

  // 每次有检测机来都判断一遍要不要自动切（AUTO_FAILOVER 没开就什么都不做）。出错不影响回给检测机的列表
  try {
    await runFailover(state);
  } catch (e) {
    console.error("自动切换出错", e);
  }

  const sb = standbyConfig();
  const nodes = state.nodes;
  const standbys = ("error" in sb ? [] : sb.standbys).map((s) => ({ name: s.name, ip: standbyIp(s.name, nodes) }));
  return Response.json({
    targets: [...probeTargets(state.records, state.hosts, state.inbounds, nodes), ...standbyTargets(standbys, state.records, state.hosts, state.inbounds)],
    interval: 300,
  });
}
