"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "../../actions";
import { adminRunExclude } from "../tier-actions";
import { useT } from "../../LangContext";

// 新节点正在从老客人身上去掉（Marzban 默认把新入站给所有人）：显示还剩几个，「现在处理一批」立刻跑，不用等定时任务
export default function PendingExclude({ names, remaining }: { names: string[]; remaining: number }) {
  const t = useT();
  const router = useRouter();
  const [result, setResult] = useState<FormState>();
  const [pending, start] = useTransition();
  return (
    <div role="status" className="alert alert-warning alert-soft mb-4 flex-wrap items-start" data-testid="pending-exclude">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-medium">
          {t(`新节点 ${names.join("、")}：正在从老客人身上去掉，还剩 ${remaining} 个客人`, `New node ${names.join(", ")}: removing it from existing customers, ${remaining} left`)}
        </span>
        <span className="text-sm">
          {t(
            "Marzban 会把新节点默认给所有老客人，这里自动帮你去掉（每 5 分钟处理 40 个）。处理完之前先别在 Host 页启用它，也先别推送给客人。",
            "Marzban gives new nodes to every existing customer by default; this removes it automatically (40 every 5 minutes). Don't enable its Host or push it until this finishes.",
          )}
        </span>
        {result?.error && <span className="text-sm text-error">{result.error}</span>}
        {result?.ok && <span className="text-sm">{result.ok}</span>}
      </div>
      <button
        type="button"
        className="btn btn-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setResult(await adminRunExclude());
            router.refresh();
          })
        }
      >
        {pending && <span className="loading loading-spinner loading-xs" />}
        {t("现在处理一批", "Process a batch now")}
      </button>
    </div>
  );
}
