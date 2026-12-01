// 微林监测的快照：定时任务（/api/cron/nodes，每 5 分钟）去微林取一次，精简后存进 settings 的 vx_monitors；
// 后台「节点」页只读这份快照，不用每次打开都等微林（一次要 3 秒左右）。取失败时保留上一次的数据，记下原因
import "server-only";
import { VX_ACTOR } from "./vx";
import { vxMcpCall, vxMcpToken } from "./vx-mcp";
import { parseMonitors, parseSnapshot, type VxSnapshot } from "./vx-monitor";
import { getSetting, setSetting } from "./tier-store";

const KEY = "vx_monitors";

export async function loadVxSnapshot(): Promise<VxSnapshot | null> {
  return parseSnapshot(await getSetting(KEY));
}

export async function refreshVxSnapshot(now: number): Promise<{ skipped: true } | { count: number } | { error: string }> {
  if (!vxMcpToken()) return { skipped: true };
  const prev = await loadVxSnapshot().catch(() => null);
  try {
    const raw = await vxMcpCall("vxping_list_monitors");
    if (!Array.isArray(raw)) throw new Error("微林回的监测列表格式不对");
    const monitors = parseMonitors(raw);
    const snap: VxSnapshot = { at: now, okAt: now, error: null, monitors };
    await setSetting(KEY, snap, VX_ACTOR);
    return { count: monitors.length };
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    const snap: VxSnapshot = { at: now, okAt: prev?.okAt ?? null, error, monitors: prev?.monitors ?? [] };
    await setSetting(KEY, snap, VX_ACTOR);
    return { error };
  }
}
