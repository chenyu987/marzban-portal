import { headers } from "next/headers";
import { site } from "@/site.config";
import { pick } from "@/lib/i18n";
import { buildManifest } from "@/lib/manifest";

// 不用 app/manifest.ts：那样 Next 输出的 <link rel="manifest"> 不带 cookie，
// 后台域名的 Cloudflare Access 会把它挡到登录页，浏览器拿不到图标，就拿标题第一个字「管」当图标。
// 链接在 app/layout.tsx 里自己写，带 crossOrigin="use-credentials"
export async function GET() {
  const admin = Boolean((await headers()).get("cf-access-jwt-assertion"));
  const body = buildManifest({
    brand: site.brand,
    description: pick(site.description, "zh"),
    themeColor: site.themeColor,
    logo: site.logo,
    admin,
  });
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/manifest+json", "cache-control": "private, max-age=3600" },
  });
}
