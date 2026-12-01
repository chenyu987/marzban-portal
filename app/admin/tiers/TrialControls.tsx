"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "../../actions";
import { adminStartTrial, adminStopTrial } from "../tier-actions";
import { useT } from "../../LangContext";

// 活动开关：单独的按钮，点了马上生效（不用和下面的设置一起保存）。
// 关着：「开始活动」（按保存好的设置开；要新建试用版时提醒 Xray 会重启一次）。
// 开着：「结束活动」（不再送，已送的照常到期）和「结束并收回」（应急：已送的也马上收回）
export default function TrialControls({ enabled, status, toMake, onTrial }: { enabled: boolean; status: string; toMake: string[]; onTrial: number }) {
  const t = useT();
  const router = useRouter();
  const [result, setResult] = useState<FormState>();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<FormState>, ask: string) => {
    if (!confirm(ask)) return;
    setResult(undefined);
    start(async () => {
      setResult(await fn());
      router.refresh();
    });
  };
  return (
    <div className="flex flex-col gap-2 rounded-box border border-base-200 p-3" data-testid="trial-controls">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-base-content/70">{t("现在：", "Now: ")}</span>
        <span className={`badge ${enabled ? "badge-success" : "badge-ghost"}`} data-testid="trial-status">
          {status}
        </span>
        <span className="grow" />
        {!enabled ? (
          <button
            type="button"
            className="btn btn-success btn-sm"
            disabled={pending}
            onClick={() =>
              run(
                adminStartTrial,
                toMake.length
                  ? t(
                      `开始加速试用活动？\n\n要先给 ${toMake.join("、")} 建试用版节点：面板和所有节点的 Xray 会重启一次，在线的客人断几秒后自动重连。`,
                      `Start the campaign?\n\nTrial copies will be created for ${toMake.join(", ")} first: Xray restarts once on the panel and all nodes, online customers drop for a few seconds.`,
                    )
                  : t("开始加速试用活动？按上面保存好的设置送。", "Start the campaign with the saved settings above?"),
              )
            }
          >
            {t("开始活动", "Start campaign")}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-warning btn-sm"
              disabled={pending}
              onClick={() => run(() => adminStopTrial(false), t("结束活动？马上不再送新的，已经送出去的照常用到期。", "End the campaign? No new trials from now; existing ones run their course."))}
            >
              {t("结束活动", "End campaign")}
            </button>
            <button
              type="button"
              className="btn btn-error btn-sm"
              disabled={pending}
              onClick={() =>
                run(
                  () => adminStopTrial(true),
                  t(
                    `结束活动并收回全部试用？\n\n马上不再送新的，正在试用的 ${onTrial} 个订阅也马上收回送的节点（客人自己套餐的节点不动）。用于中转出问题等紧急情况。`,
                    `End the campaign and take back all trials?\n\nNo new trials, and the ${onTrial} subscription(s) on trial lose the extra nodes right away (their own plan is untouched). For emergencies.`,
                  ),
                )
              }
            >
              {t("结束并收回已送的", "End and take back")}
            </button>
          </>
        )}
        {pending && <span className="loading loading-spinner loading-xs" />}
      </div>
      {pending && !enabled && toMake.length > 0 && <p className="text-xs text-base-content/60">{t("正在建试用版节点…", "Creating trial copies…")}</p>}
      {result?.error && <div className="alert alert-error alert-soft text-sm">{result.error}</div>}
      {result?.ok && <div className="alert alert-success alert-soft text-sm">{result.ok}</div>}
    </div>
  );
}
