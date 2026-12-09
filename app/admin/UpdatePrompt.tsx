"use client";
import { useEffect, useState } from "react";
import { useT } from "../LangContext";
import { isNewVersion } from "@/lib/version";

const LOADED = process.env.BUILD_ID;
const EVERY_MS = 5 * 60 * 1000;

// 后台部署了新版本时，右下角提示「有新版本」，点「更新」重新载入。
// 每 5 分钟问一次，切回这个窗口时也问一次（装成桌面 App 后常常一直开着）
export default function UpdatePrompt() {
  const t = useT();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (ready) return;
    let stopped = false;
    const check = async () => {
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        const { v } = (await r.json()) as { v?: string };
        if (!stopped && isNewVersion(LOADED, v)) setReady(true);
      } catch {
        // 断网或接口出错：下次再问
      }
    };
    const onVisible = () => document.visibilityState === "visible" && check();
    const timer = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
    };
  }, [ready]);

  if (!ready) return null;
  return (
    <div className="toast toast-end z-50">
      <div role="status" className="alert alert-info alert-soft shadow-lg">
        <span>{t("后台有新版本", "A new version is available")}</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => location.reload()}>
          {t("更新", "Update")}
        </button>
      </div>
    </div>
  );
}
