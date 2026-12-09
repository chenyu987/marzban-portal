import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import UpdatePrompt from "./UpdatePrompt";
import { THEME_COOKIE, pageThemeColor, parseTheme } from "@/lib/theme";

// 只管页面标题和不让搜索引擎收录。权限检查不在这里做（layout 不是每次都重新执行），每个页面和 action 自己调 requireAdmin()
export const metadata: Metadata = { title: "管理后台", robots: { index: false, follow: false } };

// 装成桌面 App 后标题栏跟页面底色一样，不用品牌蓝
export async function generateViewport(): Promise<Viewport> {
  return { themeColor: pageThemeColor(parseTheme((await cookies()).get(THEME_COOKIE)?.value)) };
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <UpdatePrompt />
    </>
  );
}
