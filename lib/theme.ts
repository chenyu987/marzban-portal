// 深浅色：客人在「账户」页选，记在 cookie 里，服务器渲染时就写到 <html data-theme>，打开页面不会先闪一下别的颜色。
// 没选过就是「跟随系统」：不写 data-theme，按系统的深色模式（globals.css 里 brand-dark 的 prefersdark）
export type Theme = "system" | "light" | "dark";
export const THEME_COOKIE = "theme";

export function parseTheme(v: string | null | undefined): Theme {
  return v === "light" || v === "dark" ? v : "system";
}

// <html data-theme> 的值，对应 globals.css 里的两套主题；跟随系统时不写
export function themeAttr(theme: Theme): string | undefined {
  return theme === "light" ? "brand" : theme === "dark" ? "brand-dark" : undefined;
}

// 后台装成 App 后标题栏的颜色：和页面底色（globals.css 的 base-200）一样，不用品牌蓝，免得太醒目。
// 选了深 / 浅就只给一种；跟随系统时按系统深色模式分两种
const BASE_200 = { light: "#f4f7fc", dark: "#0c1019" };
export function pageThemeColor(theme: Theme): string | { media: string; color: string }[] {
  if (theme !== "system") return BASE_200[theme];
  return [
    { media: "(prefers-color-scheme: light)", color: BASE_200.light },
    { media: "(prefers-color-scheme: dark)", color: BASE_200.dark },
  ];
}
