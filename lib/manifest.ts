import type { MetadataRoute } from "next";

type Logo = { icon192?: string; icon512?: string; maskable512?: string };

// 「添加到主屏幕 / 安装为 App」用的 manifest。客人站直接进我的订阅；
// 后台域名（前面挡着 Cloudflare Access）装出来的 App 直接进 /admin，名字带「管理」，图标和客人站一样
export function buildManifest(opts: {
  brand: string;
  description: string;
  themeColor?: string;
  logo?: Logo;
  admin: boolean;
}): MetadataRoute.Manifest {
  const { logo } = opts;
  const icons: MetadataRoute.Manifest["icons"] = [];
  if (logo?.icon192) icons.push({ src: logo.icon192, sizes: "192x192", type: "image/png" });
  if (logo?.icon512) icons.push({ src: logo.icon512, sizes: "512x512", type: "image/png" });
  if (logo?.maskable512) icons.push({ src: logo.maskable512, sizes: "512x512", type: "image/png", purpose: "maskable" });
  const name = opts.admin ? `${opts.brand} 管理` : opts.brand;
  return {
    id: opts.admin ? "/admin" : "/dashboard",
    name,
    short_name: name,
    description: opts.description,
    start_url: opts.admin ? "/admin" : "/dashboard",
    display: "standalone",
    background_color: "#f5f7fb",
    theme_color: opts.themeColor ?? "#ffffff",
    icons,
  };
}
