// 微林（VX.link）监测的告警 WebHook（格式见 lib/vx.ts）。网址里的口令对不上 VX_WEBHOOK 一律 404。
// 收到就记操作日志（原始内容也记，方便以后对格式）；「丢包」规则的告警再更新这条线路对这个地址的状态（probe.state）、
// 推送「疑似被墙 / 已恢复」，并判断一遍要不要自动切到备用机（lib/failover-run.ts）
import { logAdmin } from "@/lib/admin";
import { checkIPv4 } from "@/lib/dns-switch";
import { env, nowSec } from "@/lib/env";
import { encodeState, stateTarget } from "@/lib/failover";
import { failoverMode, runFailover } from "@/lib/failover-run";
import { upsertLogRow } from "@/lib/log-row";
import { sendAdminMail } from "@/lib/mail";
import { sendPush } from "@/lib/push";
import { findStandby } from "@/lib/standby";
import { lineState, type LineState } from "@/lib/standby-state";
import { parseVx, VX_ACTOR, vxToken } from "@/lib/vx";
import { site } from "@/site.config";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });
const MAX_BODY = 4096;

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const want = vxToken((env() as unknown as { VX_WEBHOOK?: string }).VX_WEBHOOK);
  const { token } = await params;
  // 按固定时间比较口令（和备用机、检测机一样）
  if (!want || !findStandby([{ name: "vx", token: want }], token)) return notFound();

  // 微林一条告警两三百字节。地址是公开的，太大的不读，免得被人拿大请求占资源
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new Response("Too large", { status: 413 });
  const raw = (await req.text()).slice(0, MAX_BODY);
  const form = Object.fromEntries(new URLSearchParams(raw));
  const r = parseVx(form);
  if ("ping" in r) return new Response("ok");
  const actor = VX_ACTOR;
  if ("error" in r) {
    await logAdmin({ id: null, email: actor }, "vx.alert", null, `看不懂：${r.error}｜${raw.slice(0, 300)}`);
    return new Response("ok");
  }
  const a = r.alert;
  await logAdmin({ id: null, email: actor }, "vx.alert", a.name, `${a.rule}｜${a.rawStatus}｜${a.value}｜${raw.slice(0, 300)}`);
  // 延迟规则的告警、认不出的状态只记日志
  if (!a.loss || a.status === "other") return new Response("ok");

  let state: LineState | null = null;
  try {
    state = await lineState();
  } catch (e) {
    console.error("微林告警：查 DNS / Marzban 出错", e);
  }
  const now = nowSec();
  // 地址本身是 IP（备用机）就记它；域名就记它现在指向的 IP，查不到记 null（自动切换不认 null）
  const ip = "ip" in checkIPv4(a.host) ? a.host : (state?.records.find((x) => x.name.toLowerCase() === a.host)?.content ?? null);
  await upsertLogRow(actor, "probe.state", stateTarget(a.source, a.host), encodeState({ down: a.status === "down", ip, since: now }));

  const node = ip ? state?.nodes.find((n) => n.address === ip)?.name : undefined;
  const label = node ?? a.name.replace(/[-－—][^-－—]*$/, "");
  const title = a.status === "down" ? `【疑似被墙】${label}（${a.source}）` : `【已恢复】${label}（${a.source}）`;
  const text =
    a.status === "down"
      ? `${label}（${a.host}${a.port ? `:${a.port}` : ""}）：微林「${a.name}」报 ${a.rule}，现在 ${a.value}。另一条线路也报的话很可能是被墙了。${
          site.admin.url ? `\n\n去后台：${site.admin.url}/admin/dns` : ""
        }`
      : `${label}（${a.host}${a.port ? `:${a.port}` : ""}）：微林「${a.name}」报恢复，现在 ${a.value}。`;
  // 单条来源的「疑似被墙 / 已恢复」：开了自动切换（notify / on）时只记日志，不发邮件也不推微信。
  // 所有来源都报时，自动切换会自己发「已自动切换 / 只提醒 / 请手动处理」；单条线路常因拥堵误报
  // （晚高峰某条线路常报 50～65% 丢包，一条一封会把管理员邮箱刷屏）。没开自动切换时没人替管理员判断，照旧每条都发
  if (failoverMode() === "off") {
    await sendAdminMail(title, text);
    await sendPush(title, text);
  }

  if (state)
    try {
      await runFailover(state);
    } catch (e) {
      console.error("自动切换出错", e);
    }
  return new Response("ok");
}
