// 开通成功邮件（纯文字，单独放这里方便测试）：新开、续期、升级在 Marzban 上做好之后发给客人，写清套餐和到期时间。
// 兑换码、余额购买、转账单确认（客人点「我已付款」或管理员确认）三个入口都发，见 lib/orders.ts 的 sendActivationMail。
// 不放订阅链接本身：客人登录 portal 才能看到
import { site } from "@/site.config";
import { formatExpire, formatSubCode } from "./format";
import { makeT, type Lang } from "./i18n";
import { mailBody, mailGreeting, mailSupportLine } from "./mail-text";

export type ActivationKind = "new" | "renew" | "upgrade";

export function activationMail(
  lang: Lang,
  a: { kind: ActivationKind; planName: string; code: string | null; expire: number | null },
) {
  const t = makeT(lang);
  const link = (path: string) => new URL(path, site.siteUrl).toString();
  const sub = formatSubCode(a.code);
  const subject =
    a.kind === "new"
      ? t(`${site.brand} 订阅已开通`, `Your ${site.brand} subscription is active`)
      : a.kind === "renew"
        ? t(`${site.brand} 订阅已续费`, `Your ${site.brand} subscription has been renewed`)
        : t(`${site.brand} 订阅已升级`, `Your ${site.brand} subscription has been upgraded`);
  const head =
    a.kind === "new"
      ? t(`你的 ${a.planName} 已经开通，订阅编号 ${sub}。`, `Your ${a.planName} is now active (subscription ${sub}).`)
      : a.kind === "renew"
        ? t(`你的订阅 ${sub}（${a.planName}）已经续费成功，不用重新导入，App 里刷新一下就行。`, `Your subscription ${sub} (${a.planName}) has been renewed. No need to import again; just refresh it in the app.`)
        : t(`你的订阅 ${sub} 已经升级到 ${a.planName}，到期时间不变，App 里刷新一下订阅就能用上新节点。`, `Your subscription ${sub} has been upgraded to ${a.planName}. The expiry date stays the same; refresh it in the app to get the new servers.`);
  const when = a.expire
    ? t(`到期时间：${formatExpire(a.expire, lang)}（北京时间）`, `Expires: ${formatExpire(a.expire, "en")} (Beijing time)`)
    : t("到期时间：永不到期", "Expires: never");
  const text = mailBody([
    mailGreeting(t),
    head,
    when,
    a.kind === "new"
      ? t(`登录后在「我的订阅」复制订阅链接，按教程导入 App：${link("/dashboard")}`, `Sign in and copy your subscription link from My subscriptions, then import it into the app: ${link("/dashboard")}`)
      : t(`查看订阅：${link("/dashboard")}`, `View your subscription: ${link("/dashboard")}`),
    a.kind === "new" ? t(`安装教程：${link("/tutorial")}`, `Setup guide: ${link("/tutorial")}`) : "",
    mailSupportLine(t),
  ]);
  return { subject, text };
}
