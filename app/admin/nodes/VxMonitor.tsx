"use client";

// 节点卡片右下角的微林监测：每条线路一个小标签（延迟 · 丢包，按丢包上色），后面一排最近 24 小时的可用性色块
// （几条线路合成一排，每小时取最差的，鼠标放上去看每条线路）。数据是定时任务存的快照，见 lib/vx-store.ts。
// 点线路标签、或者点「图表」按钮（VxChartButton，节点卡片上放在重连 / 停用那一排最右边），弹出微林图表（VxChart.tsx）
import { useState } from "react";
import { LINE_EN, lossLevel, mergeUptime, type VxLevel, type VxMon } from "@/lib/vx-monitor";
import type { Lang } from "@/lib/i18n";
import { VxChartDialog } from "./VxChart";

const PILL: Record<VxLevel, string> = { ok: "badge-success", warn: "badge-warning", bad: "badge-error", none: "badge-ghost" };
const CELL: Record<string, string> = { g: "bg-success", b: "bg-info", y: "bg-warning", r: "bg-error", n: "bg-base-300" };

const ChartIcon = () => (
  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M2 13.5h12M3.5 11l3-4 2.5 2.5L13 4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// 「图表」按钮：弹窗里电信、联通各一栏
export function VxChartButton({ mons, lang, className = "" }: { mons: VxMon[]; lang: Lang; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`btn btn-xs btn-soft btn-primary gap-1 ${className}`} onClick={() => setOpen(true)} data-testid="vx-chart-open">
        <ChartIcon />
        {lang === "en" ? "Chart" : "图表"}
      </button>
      {open && <VxChartDialog mons={mons} onClose={() => setOpen(false)} />}
    </>
  );
}

// button：后面要不要跟一个「图表」按钮（节点卡片上按钮放在操作那一排，这里就不放；加速线路那几行放）
export function VxStrip({ mons, lang, button = false }: { mons: VxMon[]; lang: Lang; button?: boolean }) {
  const en = lang === "en";
  const line = (l: string) => (en ? (LINE_EN[l] ?? l) : l);
  const cells = mergeUptime(mons);
  const [open, setOpen] = useState(false);
  const word: Record<string, string> = en ? { 高: "high", 中: "medium", 低: "low", 无: "none", 没数据: "no data" } : {};
  return (
    // 手机上（窄于 sm）：标签一行，色块单独一行、撑满宽度，每格变宽；电脑上标签和色块排一行，靠右
    <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:items-center" data-testid="vx">
      <div className="flex flex-wrap items-center gap-1.5">
      {mons.map((m) => {
        const level = lossLevel(m);
        return (
          <button
            type="button"
            key={m.id}
            className={`badge badge-sm badge-soft ${PILL[level]} cursor-pointer gap-1 hover:brightness-95`}
            data-level={level}
            title={`${m.name}｜${m.host}${m.port ? `:${m.port}` : ""}｜${en ? "click for chart" : "点开看图表"}`}
            onClick={() => setOpen(true)}
          >
            {line(m.line)} {m.ok && m.avg !== null ? `${Math.round(m.avg)}ms` : "-"}
            {m.ok && m.lost !== null ? ` · ${Math.round(m.lost)}%` : ""}
          </button>
        );
      })}
      </div>
      {cells.length > 0 && (
        <span className="flex w-full items-center gap-px sm:ml-1 sm:w-auto" aria-label={en ? "Availability, last 24 hours" : "最近 24 小时可用性"}>
          {cells.map((c, i) => (
            <span
              key={i}
              className={`h-3 flex-1 rounded-[1px] sm:h-3.5 sm:w-1 sm:flex-none ${CELL[c.c] ?? CELL.n}`}
              title={`${c.at}  ${en ? c.detail.replace(/(高|中|低|无|没数据)/g, (w) => word[w] ?? w).replace(/(电信|联通|移动)/g, (w) => LINE_EN[w] ?? w) : c.detail}`}
            />
          ))}
        </span>
      )}
      {button && <VxChartButton mons={mons} lang={lang} className="w-fit sm:ml-1" />}
      {open && <VxChartDialog mons={mons} onClose={() => setOpen(false)} />}
    </div>
  );
}
