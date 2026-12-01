"use client";

import { useActionState, useState } from "react";
import { adminSaveTrial } from "../tier-actions";
import { useT } from "../../LangContext";
import type { TrialNode } from "./types";

// 加速试用活动的设置：送哪些节点、送几天、活动起止时间（北京时间，留空 = 不限）。开没开用表单下面单独的按钮（TrialControls）。
// 只列微林中转节点（直连节点不参加试用）。勾的中转在活动开始时自动建一个试用版（客户端里名字是「🎁试用 …」，极速客人看到的不变），建的时候 Xray 重启一次
export default function TrialForm({ enabled, days, from, until, nodes, picked }: { enabled: boolean; days: number; from: string; until: string; nodes: TrialNode[]; picked: string[] }) {
  const t = useT();
  const [state, action, pending] = useActionState(adminSaveTrial, undefined);
  const [sel, setSel] = useState<string[]>(picked);
  const toggle = (tag: string) => setSel((s) => (s.includes(tag) ? s.filter((x) => x !== tag) : [...s, tag]));
  // 保存时要新建试用版的（活动开着、勾了、还没建）。活动关着时保存不建，开始活动时再建
  const toMake = enabled ? nodes.filter((n) => sel.includes(n.tag) && n.copy === "none") : [];
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const ask = toMake.length
          ? t(
              `保存设置？活动正开着，要给 ${toMake.map((n) => n.label).join("、")} 新建试用版节点：面板和所有节点的 Xray 会重启一次，在线的客人断几秒后自动重连。`,
              `Save settings? The campaign is on, so trial copies will be created for ${toMake.map((n) => n.label).join(", ")}: Xray restarts once on the panel and all nodes, online customers drop for a few seconds.`,
            )
          : t("保存加速试用的设置？", "Save trial settings?");
        if (!confirm(ask)) e.preventDefault();
      }}
      className="flex flex-col gap-3"
    >
      <fieldset className="flex flex-col gap-2" data-testid="trial-nodes">
        <legend className="mb-1 text-sm text-base-content/70">{t("送哪些微林加速节点", "VX.link relay nodes to give")}</legend>
        {nodes.length === 0 && <p className="text-sm text-base-content/50">{t("还没有微林中转节点（入站 tag 以 RLY 结尾的）", "No VX.link relay nodes yet (inbound tags ending in RLY)")}</p>}
        {nodes.map((n) => {
          const checked = sel.includes(n.tag);
          return (
            <label key={n.tag} className={`flex cursor-pointer gap-3 rounded-box border p-3 ${checked ? "border-primary/40 bg-primary/5" : "border-base-200"}`} data-testid="trial-node">
              <input type="checkbox" name="tags" value={n.tag} checked={checked} onChange={() => toggle(n.tag)} className="checkbox checkbox-sm checkbox-primary mt-0.5" />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-bold">{n.label}</span>
                  <span className="text-xs text-base-content/40">{n.tag}</span>
                </span>
                <span className="text-sm text-base-content/70" data-copy={n.copy}>
                    {n.copy === "ready" && (
                      <>
                        {t("试用版已启用，试用客人看到的是 ", "Trial copy is live; trial customers see ")}
                        <b>{n.copyLabel}</b>
                        {t("，极速客人看到的不变", "; Premium customers' node name is unchanged")}
                      </>
                    )}
                    {n.copy === "pending" && (
                      <>
                        {t("试用版已建好（", "Trial copy created (")}
                        <b>{n.copyLabel}</b>
                        {t("），正在从老客人身上去掉，去完自动启用（几分钟）", "); being removed from existing customers, switches on automatically in a few minutes")}
                      </>
                    )}
                    {n.copy === "off" && (
                      <>
                        {t("试用版（", "Trial copy (")}
                        <b>{n.copyLabel}</b>
                        {t("）活动结束、送的都到期后已自动停用，下次开始活动自动启用", ") was switched off after the campaign and all trials ended; it comes back when the next campaign starts")}
                      </>
                    )}
                    {n.copy === "none" && (
                      <>
                        {t("活动开始时自动建一个试用版，试用客人看到的是 ", "A trial copy is created when the campaign runs; trial customers will see ")}
                        <b>{n.copyLabel}</b>
                        {t("，极速客人看到的不变。建的时候要重启一次 Xray", "; Premium is unchanged. Creating it restarts Xray once")}
                      </>
                    )}
                  </span>
                {n.has.length > 0 && <span className="text-xs text-base-content/50">{t(`${n.has.join("、")}本来就有，不重复送`, `${n.has.join(", ")} already ha${n.has.length > 1 ? "ve" : "s"} it`)}</span>}
                {n.landingMissing.length > 0 && (
                  <span className="text-xs text-warning" data-testid="trial-landing-warn">
                    {t(
                      `⚠ 这条中转落到「${n.landing}」，${n.landingMissing.join("、")}没有这个节点，这些客人试用会连不上。先在「每一档的节点」里给它们勾上`,
                      `⚠ This relay lands on "${n.landing}", which ${n.landingMissing.join(", ")} doesn't have, so their trial won't connect. Tick it for them under "Nodes per tier" first`,
                    )}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-base-content/70">{t("送几天（1–30）", "Trial days (1–30)")}</span>
          <input name="days" defaultValue={days} inputMode="numeric" className="input input-sm w-full" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-base-content/70">{t("活动开始（北京时间，空 = 马上）", "Starts (Beijing time, blank = now)")}</span>
          <input type="datetime-local" name="from" defaultValue={from} className="input input-sm w-full" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-base-content/70">{t("活动结束（北京时间，空 = 一直开）", "Ends (Beijing time, blank = no end)")}</span>
          <input type="datetime-local" name="until" defaultValue={until} className="input input-sm w-full" />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn btn-primary btn-sm" disabled={pending}>
          {t("保存设置", "Save settings")}
        </button>
        {pending && <span className="loading loading-spinner loading-xs" />}
        {pending && toMake.length > 0 && <span className="text-xs text-base-content/60">{t("正在建试用版节点…", "Creating trial copies…")}</span>}
      </div>
      {state?.error && <div className="alert alert-error alert-soft text-sm">{state.error}</div>}
      {state?.ok && <div className="alert alert-success alert-soft text-sm">{state.ok}</div>}
    </form>
  );
}
