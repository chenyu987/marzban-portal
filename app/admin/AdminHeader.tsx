"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { adminLogout } from "./actions";
import { Logo } from "../Brand";
import { MenuButton, MenuSheet, useMenuOpen } from "../MobileMenu";
import CommandPalette from "./CommandPalette";
import { useT } from "../LangContext";
import type { T } from "@/lib/i18n";

// 后台导航按用途分三组：日常（订阅（后台首页；客人也在这里，页面顶上的标签切换）、订单、兑换码）、线路（节点、分档、Host、域名）、记录（日志）。
// 当前页高亮；宽屏摆在顶部，太窄时横向滑动不换行；手机上和客人页一样是右上角的整屏菜单（见 MobileMenu.tsx）
const groups = (t: T): { href: string; label: string }[][] => [
  [
    { href: "/admin/users", label: t("订阅", "Subscriptions") },
    { href: "/admin/orders", label: t("订单", "Orders") },
    { href: "/admin/codes", label: t("兑换码", "Codes") },
  ],
  [
    { href: "/admin/nodes", label: t("节点", "Nodes") },
    { href: "/admin/tiers", label: t("分档", "Tiers") },
    { href: "/admin/hosts", label: "Host" },
    { href: "/admin/dns", label: t("域名", "DNS") },
  ],
  [{ href: "/admin/logs", label: t("日志", "Logs") }],
];

export default function AdminHeader({ email }: { email: string }) {
  const path = usePathname();
  const t = useT();
  const GROUPS = groups(t);
  const MENU_LINKS = [...GROUPS.flat(), { href: "/admin/account", label: t("账户", "Account") }];
  const MENU_LABELS = { menu: t("菜单", "Menu"), open: t("打开菜单", "Open menu"), close: t("关闭菜单", "Close menu"), logout: t("退出", "Log out") };
  const [open, setOpen] = useMenuOpen();
  // 客人页和订阅页是同一个入口
  const under = (href: string, p: string) => p === href || p.startsWith(`${href}/`);
  const active = (href: string) => under(href, path) || (href === "/admin/users" && under("/admin/customers", path));
  return (
    <>
      <header className="sticky top-0 z-10 -mx-4 mb-2 flex items-center gap-2 border-b border-base-300 bg-base-200/90 px-4 py-2 backdrop-blur">
        <Link href="/admin/users" className="mr-1 flex shrink-0 items-center gap-2 text-lg font-bold">
          <Logo size={26} />
          {t("管理后台", "Admin")}
        </Link>
        <nav className="-mx-1 hidden flex-1 items-center gap-1 overflow-x-auto px-1 whitespace-nowrap sm:flex">
          {GROUPS.map((g, i) => (
            <div key={i} className="flex items-center gap-1">
              {i > 0 && <span className="mx-1 h-4 w-px bg-base-300" aria-hidden />}
              {g.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={active(l.href) ? "page" : undefined}
                  className={`btn btn-sm ${active(l.href) ? "btn-soft btn-primary" : "btn-ghost"}`}
                >
                  {l.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <span className="flex-1 sm:hidden" />
        <CommandPalette />
        {/* 右上角「账户」，和客人那边一样；在账户页时高亮，鼠标停上去显示登录的邮箱。手机上在菜单里 */}
        <Link
          href="/admin/account"
          title={email}
          aria-current={active("/admin/account") ? "page" : undefined}
          className={`btn btn-sm shrink-0 max-sm:hidden ${active("/admin/account") ? "btn-soft btn-primary" : "btn-ghost"}`}
        >
          {MENU_LINKS[MENU_LINKS.length - 1].label}
        </Link>
        <form action={adminLogout} className="hidden shrink-0 sm:block">
          <button className="btn btn-ghost btn-sm">{MENU_LABELS.logout}</button>
        </form>
        <MenuButton open={open} onOpen={() => setOpen(true)} label={MENU_LABELS.open} />
      </header>
      <MenuSheet open={open} onClose={() => setOpen(false)} links={MENU_LINKS} isActive={active} logout={adminLogout} labels={MENU_LABELS} />
    </>
  );
}
