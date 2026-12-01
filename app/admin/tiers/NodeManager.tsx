"use client";

import { useState } from "react";
import { useT } from "../../LangContext";
import type { TierMap } from "@/lib/tiers";
import PushPanel from "./PushPanel";
import PullPanel from "./PullPanel";
import type { NodeInfo, SubRow, TierInfo } from "./types";

// 「节点管理」：顶上切换推送节点 / 收回节点。推送从节点出发（选节点 → 选客人），收回从客人出发（列出有单独推送节点的客人 → 勾要收回的）
// newNodes：还在从老客人身上去掉的新节点，处理完之前不让推送，收回列表里也先不算它
export default function NodeManager(props: { nodes: NodeInfo[]; tiers: TierInfo[]; subs: SubRow[]; map: TierMap; newNodes: string[] }) {
  const t = useT();
  const [mode, setMode] = useState<"push" | "pull">("push");
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label={t("推送还是收回", "Push or take back")} className="tabs tabs-box w-fit">
        {(
          [
            ["push", t("推送节点", "Push nodes")],
            ["pull", t("收回节点", "Take back nodes")],
          ] as const
        ).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={mode === v} className={`tab ${mode === v ? "tab-active" : ""}`} onClick={() => setMode(v)}>
            {label}
          </button>
        ))}
      </div>
      {mode === "push" ? <PushPanel {...props} /> : <PullPanel {...props} />}
    </div>
  );
}
