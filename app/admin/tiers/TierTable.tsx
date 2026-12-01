"use client";

import { useState, useTransition } from "react";
import type { FormState } from "../../actions";
import { adminSaveTiers } from "../tier-actions";
import { useT } from "../../LangContext";
import type { TierFlags, TierMap } from "@/lib/tiers";
import type { NodeInfo, TierInfo } from "./types";

const NONE: TierFlags = { standard: false, fast: false, premium: false };

// 勾选表：行是节点（城市名，tag 小字），列是档位（表头下写对应的套餐和现在多少人），最后一行是每一档一共几个节点。
// 管理员一列不能改，写「全部」。改了的格子标黄，改完点保存
export default function TierTable({ nodes, map, tiers, adminLabel }: { nodes: NodeInfo[]; map: TierMap; tiers: TierInfo[]; adminLabel: string }) {
  const t = useT();
  const [rows, setRows] = useState<TierMap>(map);
  const [saved, setSaved] = useState<TierMap>(map);
  const [result, setResult] = useState<FormState>();
  const [pending, start] = useTransition();
  const flags = (m: TierMap, tag: string) => m[tag] ?? NONE;
  const changed = nodes.flatMap((n) => tiers.filter((x) => flags(rows, n.tag)[x.id] !== flags(saved, n.tag)[x.id]).map((x) => `${n.tag}:${x.id}`));
  const dirty = changed.length > 0;

  function save() {
    if (!confirm(t(`保存 ${changed.length} 处改动？只影响以后新开和续期的订阅`, `Save ${changed.length} change(s)? Only affects new and renewed subscriptions`))) return;
    const form = new FormData();
    form.set("map", JSON.stringify(rows));
    setResult(undefined);
    start(async () => {
      const r = await adminSaveTiers(undefined, form);
      setResult(r);
      if (r?.ok) setSaved(rows);
    });
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      {/* 手机上：每个节点一张卡片，三档是三个能点的块（点一下切换），不用左右滑表格 */}
      <div className="flex flex-col divide-y divide-base-300 sm:hidden" data-testid="tier-cards">
        <div className="flex flex-col gap-1 p-4 text-xs text-base-content/60">
          {tiers.map((x) => (
            <div key={x.id}>
              <b className="text-base-content">{x.label}</b>：{x.plans} · {t(`${x.users} 个订阅`, `${x.users} subs`)} · {t(`能用 ${nodes.filter((n) => flags(rows, n.tag)[x.id]).length} 个节点`, `${nodes.filter((n) => flags(rows, n.tag)[x.id]).length} nodes`)}
            </div>
          ))}
          <div>
            <b className="text-base-content">{adminLabel}</b>：{t("固定全部节点", "always all nodes")}
          </div>
        </div>
        {nodes.map((n) => {
          const f = flags(rows, n.tag);
          const none = !f.standard && !f.fast && !f.premium;
          return (
            <div key={n.tag} className={`flex flex-col gap-2 p-4 ${none ? "bg-base-200/60" : ""}`}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{n.label ?? n.tag}</span>
                {n.label && <span className="text-xs text-base-content/50">{n.tag}</span>}
                {none && <span className="badge badge-warning badge-xs">{t("只有管理员", "admin only")}</span>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {tiers.map((x) => {
                  const diff = f[x.id] !== flags(saved, n.tag)[x.id];
                  return (
                    <button
                      key={x.id}
                      type="button"
                      aria-pressed={f[x.id]}
                      onClick={() => setRows({ ...rows, [n.tag]: { ...f, [x.id]: !f[x.id] } })}
                      className={`btn btn-sm ${f[x.id] ? "btn-primary" : "btn-outline border-base-300 text-base-content/50"} ${diff ? "ring-2 ring-warning" : ""}`}
                    >
                      {f[x.id] ? "✓ " : ""}
                      {x.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="hidden overflow-x-auto sm:block">
        <table className="table" data-testid="tier-table">
          <thead>
            <tr className="align-bottom">
              <th>{t("节点", "Node")}</th>
              {tiers.map((x) => (
                <th key={x.id} className="text-center">
                  <div className="text-base text-base-content">{x.label}</div>
                  <div className="mx-auto max-w-32 text-xs font-normal whitespace-normal">{x.plans}</div>
                  <div className="font-normal text-base-content/50">{t(`${x.users} 个订阅`, `${x.users} subs`)}</div>
                </th>
              ))}
              <th className="text-center">
                <div className="text-base text-base-content">{adminLabel}</div>
                <div className="font-normal text-base-content/50">{t("固定全部", "always all")}</div>
              </th>
            </tr>
          </thead>
          <tbody>
            {nodes.map((n) => {
              const f = flags(rows, n.tag);
              const none = !f.standard && !f.fast && !f.premium;
              return (
                <tr key={n.tag} data-testid="tier-row" data-tag={n.tag} className={none ? "bg-base-200/60" : ""}>
                  <td>
                    <div className="font-medium whitespace-nowrap">{n.label ?? n.tag}</div>
                    <div className="text-xs whitespace-nowrap text-base-content/50">
                      {n.label ? n.tag : ""}
                      {none && <span className="badge badge-warning badge-xs ml-1">{t("只有管理员", "admin only")}</span>}
                    </div>
                  </td>
                  {tiers.map((x) => {
                    const diff = f[x.id] !== flags(saved, n.tag)[x.id];
                    return (
                      <td key={x.id} className={`text-center ${diff ? "bg-warning/20" : ""}`}>
                        <input
                          type="checkbox"
                          className="checkbox checkbox-primary"
                          aria-label={`${n.tag} ${x.label}`}
                          checked={f[x.id]}
                          onChange={(e) => setRows({ ...rows, [n.tag]: { ...f, [x.id]: e.target.checked } })}
                        />
                      </td>
                    );
                  })}
                  <td className="text-center text-sm text-success">✓</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td>{t("一共能用", "Total")}</td>
              {tiers.map((x) => (
                <td key={x.id} className="text-center" data-testid={`tier-total-${x.id}`}>
                  {t(`${nodes.filter((n) => flags(rows, n.tag)[x.id]).length} 个节点`, `${nodes.filter((n) => flags(rows, n.tag)[x.id]).length} nodes`)}
                </td>
              ))}
              <td className="text-center">{t(`${nodes.length} 个节点`, `${nodes.length} nodes`)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {/* 保存栏：手机上贴在屏幕底部，改了不用滑回去找按钮 */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-b-box border-t border-base-300 bg-base-100 p-4">
        <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || pending} onClick={save}>
          {dirty ? t(`保存（${changed.length} 处改动）`, `Save (${changed.length})`) : t("保存", "Save")}
        </button>
        {dirty && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setRows(saved)}>
            {t("撤销改动", "Discard")}
          </button>
        )}
        {!dirty && !result && <span className="text-sm text-base-content/50">{t("勾好了再保存", "Make your changes, then save")}</span>}
        {pending && <span className="loading loading-spinner loading-xs" />}
        {result?.error && <span className="text-sm text-error">{result.error}</span>}
        {result?.ok && <span className="text-sm text-success">{result.ok}</span>}
      </div>
    </div>
  );
}
