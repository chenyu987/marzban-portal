"use client";

import type { PushState } from "../tier-actions";
import { useT } from "../../LangContext";

// 推送 / 收回点了按钮后弹出的确认框：列出会影响哪些客人、每人多了 / 少了哪些节点，点「确定」才真正执行
export default function ConfirmChanges({
  preview,
  confirmLabel,
  danger,
  pending,
  name,
  onConfirm,
  onClose,
}: {
  preview: PushState;
  confirmLabel: string;
  danger?: boolean;
  pending: boolean;
  name: (tag: string) => string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const n = preview?.changes?.length ?? 0;
  return (
    <dialog open className="modal modal-open modal-bottom sm:modal-middle" data-testid="confirm-changes">
      <div className="modal-box">
        <h3 className="text-lg font-bold">{preview?.error ? t("没法执行", "Can't do this") : (preview?.ok ?? "")}</h3>
        {preview?.error && <div className="alert alert-error alert-soft mt-3 text-sm">{preview.error}</div>}
        {!!preview?.changes?.length && (
          <ul className="mt-3 max-h-72 overflow-y-auto text-sm" data-testid="push-preview">
            {preview.changes.map((c) => (
              <li key={c.username} className="flex flex-wrap gap-x-2 border-b border-base-200 py-1 last:border-b-0">
                <span className="font-medium">{c.username}</span>
                {c.add.map((x) => (
                  <span key={x} className="text-success">
                    +{name(x)}
                  </span>
                ))}
                {c.remove.map((x) => (
                  <span key={x} className="text-error">
                    −{name(x)}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
        {!!preview?.skipped?.length && (
          <p className="mt-2 text-xs text-base-content/50">
            {t("跳过：", "Skipped: ")}
            {preview.skipped.join(t("、", ", "))}
          </p>
        )}
        {n > 0 && <p className="mt-3 text-sm text-base-content/60">{t("客人更新订阅后生效。", "Takes effect when customers update their subscription.")}</p>}
        <div className="modal-action">
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={onClose}>
            {t("取消", "Cancel")}
          </button>
          {n > 0 && (
            <button type="button" className={`btn ${danger ? "btn-error" : "btn-primary"}`} disabled={pending} onClick={onConfirm}>
              {pending && <span className="loading loading-spinner loading-xs" />}
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
      <button type="button" className="modal-backdrop" aria-label={t("关闭", "Close")} onClick={() => !pending && onClose()} />
    </dialog>
  );
}
