"use client";

import { useMemo, useState, useTransition } from "react";
import { adminPullApply, adminPullPreview, type PushState } from "../tier-actions";
import { useT } from "../../LangContext";
import ConfirmChanges from "./ConfirmChanges";
import type { TierMap } from "@/lib/tiers";
import type { NodeInfo, SubRow, TierInfo } from "./types";

// 收回节点：从客人出发。列出身上有「单独推送的节点」的客人（他的档位里本来没有、是单独给的，包括加速试用送的），
// 每个客人后面是这些节点，勾要收回的 → 先看看会影响谁 → 确定收回。可以按档位、按节点筛，也能搜名字
type Filter = "all" | "none" | NonNullable<SubRow["tier"]>;

export default function PullPanel({ nodes, tiers, subs, map, newNodes = [] }: { nodes: NodeInfo[]; tiers: TierInfo[]; subs: SubRow[]; map: TierMap; newNodes?: string[] }) {
  const t = useT();
  const name = (tag: string) => nodes.find((n) => n.tag === tag)?.label ?? tag;
  // 他的档位里没有、身上却有的节点 = 单独推送的（没记套餐的按高速算，和开户、续期时一样）
  // 还在自动去掉的新节点不算（上面的提示条在处理）
  const extras = (x: SubRow) => x.vless.filter((g) => map[g]?.[x.tier ?? "fast"] !== true && !newNodes.includes(g));
  const rows = useMemo(() => subs.map((x) => ({ ...x, extras: extras(x) })).filter((x) => x.extras.length > 0), [subs, map]);

  const [filter, setFilter] = useState<Filter>("all");
  const [node, setNode] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // 选中的：客人 → 要收回的节点
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [preview, setPreview] = useState<PushState>();
  const [result, setResult] = useState<PushState>();
  const [pending, start] = useTransition();
  const reset = () => {
    setPreview(undefined);
    setResult(undefined);
  };

  const inFilter = (x: SubRow, f: Filter) => (f === "all" ? true : f === "none" ? x.tier === null : x.tier === f);
  const shown = rows.filter((x) => {
    const q = search.trim().toLowerCase();
    return inFilter(x, filter) && (!node || x.extras.includes(node)) && (!q || x.username.toLowerCase().includes(q) || (x.who ?? "").toLowerCase().includes(q));
  });
  // 按节点筛：每个节点有几个客人是单独推送的
  const byNode = nodes.map((n) => ({ ...n, count: rows.filter((x) => x.extras.includes(n.tag)).length })).filter((n) => n.count > 0);

  const toggle = (u: string, tag: string, on: boolean) => {
    const cur = picked[u] ?? [];
    const next = on ? [...new Set([...cur, tag])] : cur.filter((g) => g !== tag);
    const copy = { ...picked };
    if (next.length) copy[u] = next;
    else delete copy[u];
    setPicked(copy);
    reset();
  };
  // 勾整个客人 = 他列出来的单独节点都收（按节点筛时只收那个节点）
  const rowTags = (x: (typeof rows)[number]) => (node ? [node] : x.extras);
  const toggleRow = (x: (typeof rows)[number], on: boolean) => {
    const copy = { ...picked };
    if (on) copy[x.username] = [...new Set([...(copy[x.username] ?? []), ...rowTags(x)])];
    else delete copy[x.username];
    setPicked(copy);
    reset();
  };
  const allPicked = shown.length > 0 && shown.every((x) => rowTags(x).every((g) => picked[x.username]?.includes(g)));
  const items = Object.entries(picked).map(([username, tags]) => ({ username, tags }));
  const tagCount = items.reduce((s, x) => s + x.tags.length, 0);
  const form = () => {
    const f = new FormData();
    f.set("items", JSON.stringify(items));
    return f;
  };
  const n = preview?.changes?.length ?? 0;

  if (!rows.length)
    return (
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-3 p-4 text-sm" data-testid="pull-panel">
          {/* 刚收回完、列表空了时，收回结果也要留着 */}
          {result?.ok && <div className="alert alert-success alert-soft">{result.ok}</div>}
          <p className="text-base-content/60" data-testid="pull-empty">
            {t("没有客人有单独推送的节点。每个客人身上的节点都和他的档位一致。", "No customer has extra nodes; everyone matches their tier.")}
          </p>
        </div>
      </div>
    );

  return (
    <div className="card bg-base-100 shadow-sm" data-testid="pull-panel">
      <div className="card-body gap-3 p-3 text-sm sm:p-4">
        <p className="text-base-content/70">
          {t(
            `有 ${rows.length} 个客人身上有单独推送的节点（他的档位里本来没有）。勾要收回的节点，确定后从这个客人身上去掉。`,
            `${rows.length} customer(s) have nodes outside their tier. Tick the ones to take back.`,
          )}
        </p>
        <div className="flex flex-wrap items-center gap-1" aria-label={t("按节点筛", "Filter by node")}>
          <span className="mr-1 text-base-content/60">{t("节点：", "Node: ")}</span>
          {[{ tag: null as string | null, label: t("全部", "All"), count: rows.length }, ...byNode.map((x) => ({ tag: x.tag as string | null, label: x.label ?? x.tag, count: x.count }))].map((o) => (
            <button
              key={o.tag ?? "all"}
              type="button"
              aria-pressed={node === o.tag}
              className={`btn btn-xs sm:btn-sm ${node === o.tag ? "btn-primary" : "btn-ghost border-base-300"}`}
              onClick={() => setNode(o.tag)}
            >
              {o.label}
              <span className="opacity-70">{o.count}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t("按档位筛", "Filter by tier")}>
          <span className="mr-1 text-base-content/60">{t("档位：", "Tier: ")}</span>
          {[...tiers.map((x) => ({ v: x.id as Filter, label: x.label })), { v: "none" as Filter, label: t("没记套餐", "No plan") }, { v: "all" as Filter, label: t("全部", "All") }].map((o) => (
            <button
              key={o.v}
              type="button"
              role="tab"
              aria-selected={filter === o.v}
              className={`btn btn-xs sm:btn-sm ${filter === o.v ? "btn-primary" : "btn-ghost border-base-300"}`}
              onClick={() => setFilter(o.v)}
            >
              {o.label}
              <span className="opacity-70">{rows.filter((x) => inFilter(x, o.v)).length}</span>
            </button>
          ))}
        </div>

        <div className="rounded-box border border-base-300">
          <div className="flex flex-wrap items-center gap-2 border-b border-base-300 p-2">
            <label className="label cursor-pointer gap-2">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                aria-label={t("全选这里列出的", "Select all listed")}
                checked={allPicked}
                disabled={!shown.length}
                onChange={(e) => {
                  const copy = { ...picked };
                  for (const x of shown) {
                    if (e.target.checked) copy[x.username] = [...new Set([...(copy[x.username] ?? []), ...rowTags(x)])];
                    else delete copy[x.username];
                  }
                  setPicked(copy);
                  reset();
                }}
              />
              <span className="text-base-content">{t(`全选（${shown.length}）`, `All (${shown.length})`)}</span>
            </label>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("搜名字、微信号", "Search")}
              aria-label={t("搜订阅", "Search subscriptions")}
              autoCapitalize="none"
              className="input input-sm min-w-0 flex-1"
            />
          </div>
          <ul className="max-h-96 overflow-y-auto" data-testid="pull-subs">
            {shown.map((x) => {
              const mine = picked[x.username] ?? [];
              const rowOn = rowTags(x).every((g) => mine.includes(g));
              return (
                <li key={x.username} className={`flex items-start gap-3 border-b border-base-200 px-3 py-2 last:border-b-0 ${mine.length ? "bg-error/5" : ""}`}>
                  <input type="checkbox" className="checkbox checkbox-sm mt-0.5" aria-label={x.username} checked={rowOn} onChange={(e) => toggleRow(x, e.target.checked)} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="font-medium break-all">{x.username}</span>
                      {x.who && x.who !== x.username && <span className="text-xs break-all text-base-content/60">{x.who}</span>}
                      <span className="text-xs text-base-content/50">
                        {x.plan ?? t("没记套餐", "No plan")}
                        {x.status !== "active" && <span className="ml-1 text-warning">· {x.statusText}</span>}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {x.extras.map((g) => {
                        const on = mine.includes(g);
                        const trial = x.trial?.tags.includes(g);
                        return (
                          <label key={g} title={g} className={`btn btn-xs h-auto py-1 ${on ? "btn-error" : "btn-outline border-base-300"}`}>
                            <input type="checkbox" className="hidden" aria-label={`${x.username} ${name(g)}`} checked={on} onChange={(e) => toggle(x.username, g, e.target.checked)} />
                            {on ? "✕ " : ""}
                            {name(g)}
                            {trial && <span className="font-normal opacity-70">{t(`试用，${x.trial!.until} 自动收回`, `trial, auto ${x.trial!.until}`)}</span>}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </li>
              );
            })}
            {!shown.length && <li className="p-3 text-base-content/50">{t("这里没有", "None here")}</li>}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium" data-testid="pull-picked">
            {t(`已选 ${items.length} 个客人、${tagCount} 个节点`, `${items.length} customer(s), ${tagCount} node(s)`)}
          </span>
          {!!items.length && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => {
                setPicked({});
                reset();
              }}
            >
              {t("清空", "Clear")}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 点了先弹确认框，列出会从谁身上收回什么，确定了才执行 */}
          <button
            type="button"
            className="btn btn-error"
            disabled={pending || !items.length}
            onClick={() => {
              setResult(undefined);
              start(async () => setPreview(await adminPullPreview(undefined, form())));
            }}
          >
            {pending && !preview && <span className="loading loading-spinner loading-xs" />}
            {t("收回", "Take back")}
          </button>
          {!items.length && <span className="text-base-content/50">{t("先在上面勾要收回的节点", "Tick nodes above first")}</span>}
        </div>
        {preview && (
          <ConfirmChanges
            preview={preview}
            name={name}
            danger
            pending={pending}
            confirmLabel={t(`确定收回（${n} 个客人）`, `Take back (${n})`)}
            onClose={() => setPreview(undefined)}
            onConfirm={() =>
              start(async () => {
                const r = await adminPullApply(undefined, form());
                setResult(r);
                if (r?.ok && !r.remaining) setPicked({});
                setPreview(undefined);
              })
            }
          />
        )}
        {result?.error && <div className="alert alert-error alert-soft">{result.error}</div>}
        {result?.ok && <div className="alert alert-success alert-soft">{result.ok}</div>}
      </div>
    </div>
  );
}
