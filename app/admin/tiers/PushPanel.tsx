"use client";

import { useMemo, useState, useTransition } from "react";
import { adminPushApply, adminPushPreview, type PushState } from "../tier-actions";
import { useT } from "../../LangContext";
import ConfirmChanges from "./ConfirmChanges";
import type { NodeInfo, SubRow, TierInfo } from "./types";
import type { TierMap } from "@/lib/tiers";

// 一步：左边圆圈里的序号，右边标题和内容。放在组件外面，不然每次输入都会重建、输入框丢焦点
function Step({ no, title, children }: { no: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-content">{no}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 pb-2">
        <div className="font-bold">{title}</div>
        {children}
      </div>
    </div>
  );
}

// 「节点管理」：顶上切换推送节点 / 收回节点。三步：① 哪个节点（按档位算：推送时几个该有的客人还没有，收回时几个不该有的客人还有；没有要处理的变灰）
// ② 哪些客人：先点档位筛，勾名字（可以搜、全选），没列出来的直接填订阅名，两边合在一起 ③ 先看看会影响谁，再确定。
// 改了前两步的任何一项，预览就作废，要重新看
type Filter = "all" | "none" | NonNullable<SubRow["tier"]>;

export default function PushPanel({ nodes, tiers, subs, map, newNodes = [] }: { nodes: NodeInfo[]; tiers: TierInfo[]; subs: SubRow[]; map: TierMap; newNodes?: string[] }) {
  const t = useT();
  const [tags, setTags] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const manualNames = manual
    .split(/[\s,，、]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  let usernames: string[] = [];
  const [preview, setPreview] = useState<PushState>();
  const [result, setResult] = useState<PushState>();
  const [pending, start] = useTransition();
  const name = (tag: string) => nodes.find((n) => n.tag === tag)?.label ?? tag;
  const reset = () => {
    setPreview(undefined);
    setResult(undefined);
  };
  const form = () => {
    const f = new FormData();
    f.set("tags", JSON.stringify(tags));
    f.set("mode", mode);
    f.set("target", "users");
    f.set("usernames", usernames.join(" "));
    return f;
  };
  const n = preview?.changes?.length ?? 0;
  // 收回改成了按客人来（PullPanel），这里只管推送；收回相关的分支先留着不用
  const mode = "push" as "push" | "pull";
  const open = mode === "push";
  // 这个客人的档位里该不该有这个节点（没记套餐的按高速算，和开户、续期时一样）
  const should = (x: SubRow, tag: string) => map[tag]?.[x.tier ?? "fast"] === true;
  // 推送时：档位里该有、但还没有；收回时：档位里不该有、却还有。这些才是「需要处理的」
  const wrong = (x: SubRow, tag: string) => (open ? should(x, tag) && !x.vless.includes(tag) : !should(x, tag) && x.vless.includes(tag));

  // 选了节点后：已经是这样的（推送时已经有了 / 收回时本来没有）不用处理，收起来
  const noChange = (x: SubRow) => tags.length > 0 && (open ? tags.every((g) => x.vless.includes(g)) : tags.every((g) => !x.vless.includes(g)));
  // 已选：去掉选了也不会变的人（比如先勾了、后来换了节点），再加上手动填的
  usernames = [...new Set([...picked.filter((u) => !subs.some((x) => x.username === u && noChange(x))), ...manualNames])];
  const missing = !tags.length ? t("先在第 1 步选节点", "Pick a node in step 1 first") : !usernames.length ? t("先在第 2 步选客人", "Pick customers in step 2 first") : "";
  // 档位不对的（推送时他的档位没有这个节点 / 收回时他的档位本来就该有）：照样列出来，但标出来、全选不选他
  const offTier = (x: SubRow) => tags.length > 0 && tags.some((g) => (open ? !should(x, g) : should(x, g)) && !noChange(x));
  // 第 3 步的列表：按档位筛，再按订阅名 / 微信号 / 邮箱搜
  const inFilter = (x: SubRow, f: Filter) => (f === "all" ? true : f === "none" ? x.tier === null : x.tier === f);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subs.filter((x) => inFilter(x, filter) && (!q || x.username.toLowerCase().includes(q) || (x.who ?? "").toLowerCase().includes(q)));
  }, [subs, filter, search]);
  // 选了节点后，「已拥有此节点 / 没有此节点」的人（选了也不会变）照样列在后面，但勾选框不能点，名字旁边醒目标出来
  const need = shown.filter((x) => !noChange(x));
  const done = shown.filter((x) => noChange(x));
  // 点了某一档（标准 / 高速 / 极速）= 就是要推给这一档，档位不对的也照样能选；
  // 看「全部」「没记套餐」时，档位不对的（推送时他的档位没有这个节点 / 收回时他的档位本来就该有）收起来，要单独处理时点开
  const explicit = filter !== "all" && filter !== "none";
  const [showExtra, setShowExtra] = useState(false);
  const selectable = need.filter((x) => explicit || !offTier(x));
  const extra = explicit ? [] : need.filter((x) => offTier(x));
  // 顺序：能勾的 →「档位不对，点开勾」→ 已拥有 / 没有此节点的（不能勾）
  const listed = [...selectable, ...(showExtra ? extra : [])];
  const allShownPicked = selectable.length > 0 && selectable.every((x) => picked.includes(x.username));
  const togglePick = (u: string, on: boolean) => {
    setPicked(on ? [...picked, u] : picked.filter((x) => x !== u));
    reset();
  };

  const renderRow = (x: SubRow) => {
                const on = picked.includes(x.username);
                const same = noChange(x);
                return (
                  <li key={x.username}>
                    <label className={`flex items-center gap-3 px-3 py-2 ${same ? "cursor-not-allowed bg-base-200/60" : `cursor-pointer hover:bg-base-200 ${on ? "bg-primary/5" : ""}`}`}>
                      <input
                        type="checkbox"
                        className="checkbox checkbox-sm"
                        aria-label={x.username}
                        checked={on && !same}
                        disabled={same}
                        onChange={(e) => togglePick(x.username, e.target.checked)}
                      />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="font-medium break-all">{x.username}</span>
                          {x.who && x.who !== x.username && <span className="text-xs break-all text-base-content/60">{x.who}</span>}
                          {same &&
                            (open ? (
                              <span className="badge badge-success badge-sm">{t("已拥有此节点", "Has this node")}</span>
                            ) : (
                              <span className="badge badge-neutral badge-sm">{t("没有此节点", "Doesn't have it")}</span>
                            ))}
                        </span>
                        <span className="text-xs text-base-content/50">
                          {x.plan ?? t("没记套餐", "No plan")}
                          {x.status !== "active" && <span className="ml-1 text-warning">· {x.statusText}</span>}
                          {!same && offTier(x) && <span className="ml-1 text-warning">· {open ? t("他的档位没有这个节点", "not in their tier") : t("他的档位本来就有这个节点", "part of their tier")}</span>}
                        </span>
                      </span>
                    </label>
                  </li>
                );
  };

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4 p-3 text-sm sm:p-4">
        <Step no={1} title={t("节点选择", "Pick nodes")}>
          <div className="flex flex-wrap gap-2" data-testid="push-tags">
            {nodes.map((node) => {
              const on = tags.includes(node.tag);
              // 新节点还在从老客人身上去掉：先不让推送（推了也会被去掉）
              const busy = newNodes.includes(node.tag);
              const todo = subs.filter((x) => wrong(x, node.tag)).length;
              const inTiers = tiers.filter((x) => map[node.tag]?.[x.id]).map((x) => x.label);
              // 没有要处理的客人：变灰（还能点，比如要单独给某个人开）
              const useless = todo === 0;
              const hint = open
                ? todo
                  ? t(`${todo} 个该有的客人还没有`, `${todo} should have it`)
                  : t("该有的都有了", "all set")
                : todo
                  ? t(`${todo} 个不该有的客人还有`, `${todo} shouldn't have it`)
                  : t("没有多给的", "nothing extra");
              return (
                <label key={node.tag} title={node.tag} className={`btn btn-sm h-auto min-w-40 justify-start py-1.5 ${on ? "btn-primary" : "btn-outline"} ${(useless || busy) && !on ? "opacity-40" : ""} ${busy ? "cursor-not-allowed" : ""}`}>
                  <input
                    type="checkbox"
                    className="hidden"
                    aria-label={node.label ?? node.tag}
                    disabled={busy}
                    checked={on}
                    onChange={(e) => {
                      setTags(e.target.checked ? [...tags, node.tag] : tags.filter((x) => x !== node.tag));
                      reset();
                    }}
                  />
                  <span className="flex flex-col items-start leading-tight">
                    <span>{node.label ?? node.tag}</span>
                    <span className="text-[11px] font-normal opacity-70">{busy ? t("新节点，正在从老客人身上去掉，处理完才能推送", "New node, still being removed from customers") : hint}</span>
                    <span className="text-[11px] font-normal opacity-50">{inTiers.length ? t(`给${inTiers.join("、")}`, `for ${inTiers.join(", ")}`) : t("只有管理员", "admin only")}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </Step>

        <Step no={2} title={open ? t("推送给哪些客人", "To which customers") : t("从哪些客人收回", "From which customers")}>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("按档位筛", "Filter by tier")}>
            {[
              ...tiers.map((x) => ({ v: x.id as Filter, label: x.label })),
              { v: "none" as Filter, label: t("没记套餐", "No plan") },
              { v: "all" as Filter, label: t("全部", "All") },
            ].map((o) => (
              <button
                key={o.v}
                type="button"
                role="tab"
                aria-selected={filter === o.v}
                className={`btn btn-sm ${filter === o.v ? "btn-primary" : "btn-ghost border-base-300"}`}
                onClick={() => setFilter(o.v)}
              >
                {o.label}
                <span className="opacity-70">{subs.filter((x) => inFilter(x, o.v)).length}</span>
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
                  checked={allShownPicked}
                  disabled={!selectable.length}
                  onChange={(e) => {
                    const names = selectable.map((x) => x.username);
                    setPicked(e.target.checked ? [...new Set([...picked, ...names])] : picked.filter((x) => !names.includes(x)));
                    reset();
                  }}
                />
                <span className="text-base-content">{t(`全选（${selectable.length}）`, `All (${selectable.length})`)}</span>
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
            <ul className="max-h-72 overflow-y-auto" data-testid="push-subs">
              {listed.map((x) => renderRow(x))}
              {!shown.length && <li className="p-3 text-base-content/50">{t("这一档还没有客人", "No customers here")}</li>}
              {!!shown.length && !selectable.length && !done.length && (
                <li className="p-3 text-base-content/50">{open ? t("没有需要推送的客人", "Nobody needs it") : t("没有需要收回的客人", "Nobody to take back from")}</li>
              )}
              {!!extra.length && (
                <li className="border-t border-base-300">
                  <button type="button" className="btn btn-ghost btn-sm w-full justify-start font-normal text-base-content/60" onClick={() => setShowExtra(!showExtra)}>
                    {showExtra
                      ? t("收起档位不对的客人", "Hide customers outside the tier")
                      : open
                        ? t(`还有 ${extra.length} 个客人的档位没有这个节点（要单独推给谁，点开勾）`, `${extra.length} aren't in a tier with it (show)`)
                        : t(`还有 ${extra.length} 个客人的档位本来就有这个节点（要单独收回谁的，点开勾）`, `${extra.length} have it as part of their tier (show)`)}
                  </button>
                </li>
              )}
              {done.map((x) => renderRow(x))}
            </ul>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-base-content/70">{t("上面没找到的，直接填订阅名（几个就用空格隔开）", "Not listed? Type subscription names, separated by spaces")}</span>
            <textarea
              value={manual}
              onChange={(e) => {
                setManual(e.target.value);
                reset();
              }}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder={t("比如 xiaowang lily_88", "e.g. xiaowang lily_88")}
              aria-label={t("手动输入订阅名", "Type subscription names")}
              className="textarea textarea-sm w-full"
              rows={2}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2" data-testid="push-picked">
            <span className="font-medium">{t(`已选 ${usernames.length} 个客人`, `${usernames.length} selected`)}</span>
            {!!picked.length && (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  setPicked([]);
                  reset();
                }}
              >
                {t("清空勾选", "Clear")}
              </button>
            )}
          </div>
        </Step>

        <Step no={3} title={open ? t("推送", "Push") : t("收回", "Take back")}>
          {!!tags.length && (
            <p className="text-base-content/70" data-testid="push-summary">
              {open
                ? t(`把 ${tags.map(name).join("、")} 推送给选中的 ${usernames.length} 个客人`, `Push ${tags.map(name).join(", ")} to ${usernames.length} customer(s)`)
                : t(`从选中的 ${usernames.length} 个客人收回 ${tags.map(name).join("、")}`, `Take ${tags.map(name).join(", ")} back from ${usernames.length} customer(s)`)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {/* 点了先弹确认框，列出会给谁加上什么，确定了才执行 */}
            <button
              type="button"
              className={`btn ${open ? "btn-primary" : "btn-error"}`}
              disabled={pending || !!missing}
              onClick={() => {
                setResult(undefined);
                start(async () => setPreview(await adminPushPreview(undefined, form())));
              }}
            >
              {pending && !preview && <span className="loading loading-spinner loading-xs" />}
              {open ? t("推送", "Push") : t("收回", "Take back")}
            </button>
            {missing && <span className="text-base-content/50">{missing}</span>}
          </div>
          {preview && (
            <ConfirmChanges
              preview={preview}
              name={name}
              danger={!open}
              pending={pending}
              confirmLabel={open ? t(`确定推送（${n} 个客人）`, `Push (${n})`) : t(`确定收回（${n} 个客人）`, `Take back (${n})`)}
              onClose={() => setPreview(undefined)}
              onConfirm={() =>
                start(async () => {
                  const r = await adminPushApply(undefined, form());
                  setResult(r);
                  setPreview(undefined);
                })
              }
            />
          )}
          {result?.error && <div className="alert alert-error alert-soft">{result.error}</div>}
          {result?.ok && <div className="alert alert-success alert-soft">{result.ok}</div>}
        </Step>
      </div>
    </div>
  );
}
