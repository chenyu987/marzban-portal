"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "../../actions";
import { adminSetSubAdmin } from "../tier-actions";
import { useT } from "../../LangContext";
import type { SubRow } from "./types";

// 管理员订阅：列出现在的，每个能取消；下面输入（或从下拉里选）一个订阅名设成管理员。
// 管理员订阅勾全部节点、以后新加的也自动给、批量删除时跳过。订阅详情页「档位」卡片里的开关是同一个功能
export default function AdminSubs({ admins, candidates }: { admins: string[]; candidates: SubRow[] }) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState("");
  const [result, setResult] = useState<FormState>();
  const [pending, start] = useTransition();

  function set(username: string, on: boolean) {
    const msg = on
      ? t(`把 ${username} 设成管理员订阅？马上勾上全部节点，以后新加的节点也自动给它`, `Make ${username} an admin subscription? It gets every node now and in the future`)
      : t(`取消 ${username} 的管理员？按他的套餐退回那一档的节点`, `Remove admin from ${username}? It goes back to its plan's tier`);
    if (!confirm(msg)) return;
    const f = new FormData();
    f.set("username", username);
    f.set("on", on ? "1" : "0");
    setResult(undefined);
    start(async () => {
      const r = await adminSetSubAdmin(undefined, f);
      setResult(r);
      if (r?.ok) {
        setName("");
        router.refresh();
      }
    });
  }

  const trimmed = name.trim();
  return (
    <div className="card bg-base-100 shadow-sm" data-testid="admin-subs">
      <div className="card-body gap-3 p-4">
        <div>
          <h2 className="font-bold">{t("管理员订阅", "Admin subscriptions")}</h2>
          <p className="text-sm text-base-content/60">
            {t("勾全部节点（包括只有管理员能用的），以后新加的节点也自动给；批量删除过期订阅时跳过。", "Get every node (including admin-only ones) now and in the future; skipped by bulk delete.")}
          </p>
        </div>
        {admins.length ? (
          <ul className="flex flex-col divide-y divide-base-300 rounded-box border border-base-300">
            {admins.map((u) => (
              <li key={u} className="flex items-center gap-2 px-3 py-2">
                <a className="link link-hover min-w-0 flex-1 font-medium break-all" href={`/admin/users/${encodeURIComponent(u)}`}>
                  {u}
                </a>
                <button type="button" className="btn btn-ghost btn-xs text-error" disabled={pending} onClick={() => set(u, false)}>
                  {t("取消管理员", "Remove")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-base-content/50">{t("还没有管理员订阅", "No admin subscriptions yet")}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            list="admin-sub-candidates"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder={t("订阅名，可以从下拉里选", "Subscription name (pick or type)")}
            aria-label={t("要设成管理员的订阅", "Subscription to make admin")}
            className="input input-sm min-w-0 flex-1"
          />
          <datalist id="admin-sub-candidates">
            {candidates.map((c) => (
              <option key={c.username} value={c.username}>
                {[c.who, c.plan].filter(Boolean).join(" · ")}
              </option>
            ))}
          </datalist>
          <button type="button" className="btn btn-primary btn-sm" disabled={pending || !trimmed} onClick={() => set(trimmed, true)}>
            {t("设成管理员", "Make admin")}
          </button>
          {pending && <span className="loading loading-spinner loading-xs" />}
        </div>
        {result?.error && <div className="alert alert-error alert-soft text-sm">{result.error}</div>}
        {result?.ok && <div className="alert alert-success alert-soft text-sm">{result.ok}</div>}
      </div>
    </div>
  );
}
