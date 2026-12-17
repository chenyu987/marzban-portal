"use client";

// 一段给客人复制的文字（规则之类）：上面一个「复制」按钮，下面显示内容，太长就在框里滚动
import { useState } from "react";
import { useT } from "./LangContext";

export default function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT();
  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="mt-2 flex flex-col gap-2">
      <button type="button" onClick={copy} className="btn btn-primary btn-sm self-start">
        {copied ? t("已复制 ✓", "Copied ✓") : t("复制", "Copy")}
      </button>
      <pre className="max-h-48 overflow-auto rounded-box bg-base-200 p-3 text-xs text-base-content">{text}</pre>
    </div>
  );
}
