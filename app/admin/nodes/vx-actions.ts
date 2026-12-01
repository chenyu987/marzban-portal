"use server";

// 节点页点线路标签弹出的微林图表：管理员才能取，只取快照里有的监测（不让随便传 id 去问微林）。
// 每次点开现取（微林一次 1～3 秒），不存
import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/lang";
import { vxMcpCall } from "@/lib/vx-mcp";
import { loadVxSnapshot } from "@/lib/vx-store";
import { isVxRange, parseChart, type VxChart } from "@/lib/vx-monitor";

export async function adminVxChart(id: number, rt: number): Promise<{ chart: VxChart } | { error: string }> {
  await requireAdmin();
  const { t } = await getT();
  if (!Number.isInteger(id) || !isVxRange(rt)) return { error: t("参数不对", "Bad request") };
  const snap = await loadVxSnapshot().catch(() => null);
  if (!snap?.monitors.some((m) => m.id === id)) return { error: t("没有这个监测", "No such monitor") };
  try {
    const chart = parseChart(await vxMcpCall("vxping_chart", { id, rt }));
    if (!chart) return { error: t("微林回的图表格式不对", "Unexpected chart data from VX.link") };
    return { chart };
  } catch (e) {
    return { error: t(`取不到微林图表：${e instanceof Error ? e.message : String(e)}`, `Can't load the VX.link chart: ${e instanceof Error ? e.message : String(e)}`).slice(0, 300) };
  }
}
