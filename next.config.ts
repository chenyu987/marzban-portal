import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // 每次打包一个新版本号，浏览器里的代码和服务器各带一份。后台对比两边不一样就提示「有新版本」（app/admin/UpdatePrompt.tsx）
  env: { BUILD_ID: String(Date.now()) },
};

export default nextConfig;

// 让 `next dev` 里也能用 getCloudflareContext() 拿到 D1 和环境变量（本地模拟）
initOpenNextCloudflareForDev();
