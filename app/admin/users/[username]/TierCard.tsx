"use client";

import { useState, useTransition } from "react";
import type { FormState } from "../../../actions";
import { adminSetSubAdmin } from "../../tier-actions";
import { useT } from "../../../LangContext";

// 订阅的档位、现在勾着的节点、加速试用，和「管理员订阅」开关（只能这里一个一个开）。
// 关掉之前提示会去掉哪些节点（removeOnOff 由服务器按他的套餐算好）
export default function TierCard(p: { username: string; tier: string; isAdmin: boolean; nodes: string[]; trial: string | null; removeOnOff: string[] }) {
  const t = useT();
  const [result, setResult] = useState<FormState>();
  const [isAdmin, setIsAdmin] = useState(p.isAdmin);
  const [pending, start] = useTransition();
  return (
    <div className="mb-4 rounded-box bg-base-100 p-4 shadow-sm" data-testid="tier-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-base-content/60">{t("档位", "Tier")}</span>
        <b>{isAdmin ? t("管理员（全部节点）", "Admin (all nodes)") : p.tier}</b>
      </div>
      <div className="mt-1 text-xs text-base-content/60">
        {t("现在的节点：", "Nodes now: ")}
        {p.nodes.length ? p.nodes.join("、") : t("（没有）", "(none)")}
      </div>
      {p.trial && <div className="mt-1 text-xs text-success">{p.trial}</div>}
      <label className="label mt-2 cursor-pointer justify-start gap-2">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          checked={isAdmin}
          disabled={pending}
          aria-label={t("管理员订阅", "Admin subscription")}
          onChange={(e) => {
            const on = e.target.checked;
            const msg = on
              ? t(`把 ${p.username} 设成管理员订阅？马上勾上全部节点，以后新加的节点也自动给它`, `Make ${p.username} an admin subscription? It gets every node now and in the future`)
              : t(
                  `取消 ${p.username} 的管理员？按他的套餐退回那一档的节点${p.removeOnOff.length ? `，会去掉：${p.removeOnOff.join("、")}` : ""}`,
                  `Remove admin from ${p.username}? It goes back to its plan's tier${p.removeOnOff.length ? `, removing: ${p.removeOnOff.join(", ")}` : ""}`,
                );
            if (!confirm(msg)) return;
            const f = new FormData();
            f.set("username", p.username);
            f.set("on", on ? "1" : "0");
            start(async () => {
              const r = await adminSetSubAdmin(undefined, f);
              setResult(r);
              if (r?.ok) setIsAdmin(on);
            });
          }}
        />
        <span className="text-sm">{t("管理员订阅（全部节点，批量删除时跳过）", "Admin subscription (all nodes, skipped by bulk delete)")}</span>
        {pending && <span className="loading loading-spinner loading-xs" />}
      </label>
      {result?.error && <div className="alert alert-error alert-soft mt-2 text-sm">{result.error}</div>}
      {result?.ok && <div className="alert alert-success alert-soft mt-2 text-sm">{result.ok}</div>}
    </div>
  );
}
