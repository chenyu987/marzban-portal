// 操作日志里「原地更新」的那几种行：同一个 action + target 只留一行，每次改它的时间和说明（不算操作，日志页不显示）
//   probe.heartbeat：检测机最后一次报告；probe.state：每个检测来源对每个地址的最新状态；standby.heartbeat：备用机最后一次来问
import { logAdmin } from "./admin";
import { db, nowSec } from "./env";

export const ROW_ACTIONS = ["probe.heartbeat", "probe.state", "standby.heartbeat"] as const;

// minGap：上次更新不到这么多秒就不写（备用机 15 秒来一次，没必要每次都写）
export async function upsertLogRow(actor: string, action: (typeof ROW_ACTIONS)[number], target: string, detail: string | null, minGap = 0) {
  const now = nowSec();
  const row = await db()
    .prepare("SELECT id, created_at AS at FROM admin_logs WHERE action = ? AND target = ? ORDER BY id DESC LIMIT 1")
    .bind(action, target)
    .first<{ id: number; at: number }>();
  if (row) {
    if (minGap && now - row.at < minGap) return;
    await db().prepare("UPDATE admin_logs SET created_at = ?, detail = ? WHERE id = ?").bind(now, detail, row.id).run();
  } else await logAdmin({ id: null, email: actor }, action, target, detail ?? undefined);
}

// 一种行全部取出来：target → { 时间, 说明 }
export async function readLogRows(action: (typeof ROW_ACTIONS)[number]): Promise<Map<string, { at: number; detail: string | null }>> {
  const { results } = await db()
    .prepare("SELECT target, detail, created_at AS at FROM admin_logs WHERE action = ? ORDER BY id")
    .bind(action)
    .all<{ target: string | null; detail: string | null; at: number }>();
  return new Map(results.filter((r) => r.target).map((r) => [r.target!, { at: r.at, detail: r.detail }]));
}
