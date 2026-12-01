// 节点掉线提醒的入口，顺带把到期的加速试用去掉、到期前一天发提醒邮件（lib/tier-store.ts 的 expireTrials / notifyTrials），
// 活动到结束时间自动关、活动结束且没人在试用时停用试用版节点（endTrialCampaign / retireTrialCopies），
// 再去微林取一次监测快照（lib/vx-store.ts，后台「节点」页显示）。线上由 custom-worker.ts 的定时任务（每 5 分钟）在同一个 Worker 里直接调用，带一次性口令；
// 外面的请求拿不到口令，一律 404。本地开发不用口令，e2e 直接调，可以传 ?now= 模拟时间
import { runNodeAlerts } from "@/lib/admin-alerts";
import { nowSec } from "@/lib/env";
import { activateTrialCopies, endTrialCampaign, expireTrials, notifyTrials, processPendingExclude, retireTrialCopies } from "@/lib/tier-store";
import { refreshVxSnapshot } from "@/lib/vx-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const tokens = (globalThis as { __cronTokens?: Set<string> }).__cronTokens;
  const given = req.headers.get("x-cron-token");
  const ok = process.env.NODE_ENV === "development" || (!!given && !!tokens?.has(given));
  if (!ok) return new Response("Not found", { status: 404 });
  const nowParam = Number(new URL(req.url).searchParams.get("now"));
  const now = process.env.NODE_ENV === "development" && nowParam > 0 ? nowParam : nowSec();
  const result = await runNodeAlerts(now);
  if (result.down || result.sent) console.log(`nodes: ${result.down} 个掉线，发了 ${result.sent} 封`);
  // 节点提醒出错不影响这里，这里出错也不影响节点提醒的结果
  // 活动到了结束时间：自动关掉开关
  const trialEnded = await endTrialCampaign(now).catch((e) => {
    console.error("trial: 自动结束活动出错", e);
    return false;
  });
  if (trialEnded) console.log("trial: 到了结束时间，活动已自动结束");
  const trials = await expireTrials(now).catch((e) => {
    console.error("trial: 去掉到期试用出错", e);
    return { done: [], failed: [] };
  });
  if (trials.done.length || trials.failed.length) console.log(`trial: 去掉 ${trials.done.length} 个，失败 ${trials.failed.length} 个`);
  // 到期前一天的提醒邮件
  const reminded = await notifyTrials(now).catch((e) => {
    console.error("trial: 发到期提醒出错", e);
    return { sent: [] as string[] };
  });
  if (reminded.sent.length) console.log(`trial: 发了 ${reminded.sent.length} 封到期提醒`);
  // 新节点从老客人身上去掉（Marzban 默认把新入站给所有人）
  const excluded = await processPendingExclude().catch((e) => {
    console.error("tiers: 去掉新节点出错", e);
    return { tags: [] as string[], done: [] as string[], failed: [] as string[], remaining: -1 };
  });
  if (excluded.done.length || excluded.failed.length) console.log(`tiers: 从 ${excluded.done.length} 个订阅去掉新节点 ${excluded.tags.join("、")}，还剩 ${excluded.remaining} 个`);
  // 加速试用的试用版节点：老客人身上都去掉了就启用 Host
  const trialCopies = await activateTrialCopies().catch((e) => {
    console.error("trial: 启用试用版节点出错", e);
    return [] as string[];
  });
  if (trialCopies.length) console.log(`trial: 启用试用版节点 ${trialCopies.join("、")}`);
  // 活动结束、送出去的也都到期了：停用试用版节点
  const retired = await retireTrialCopies().catch((e) => {
    console.error("trial: 停用试用版节点出错", e);
    return [] as string[];
  });
  if (retired.length) console.log(`trial: 活动已结束，停用试用版节点 ${retired.join("、")}`);
  // 微林监测的快照（后台「节点」页显示）。没配 VX_MCP_TOKEN 就跳过
  const vx = await refreshVxSnapshot(now).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  if ("error" in vx) console.error("vx: 取微林监测出错", vx.error);
  return Response.json({ ...result, trialEnded, trials, reminded, excluded, trialCopies, retired, vx });
}
