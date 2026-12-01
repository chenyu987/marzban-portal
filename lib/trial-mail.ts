// 加速试用快到期的提醒邮件（纯文字，单独放这里方便测试）。到期前一天由每 5 分钟的定时任务发（lib/tier-store.ts 的 notifyTrials）
import { site } from "@/site.config";
import { formatExpire, formatSubCode } from "./format";
import { makeT, type Lang } from "./i18n";
import { mailBody, mailGreeting, mailSupportLine } from "./mail-text";

export function trialEndingMail(lang: Lang, a: { code: string | null; username: string; until: number; nodes: number }) {
  const t = makeT(lang);
  const link = (path: string) => new URL(path, site.siteUrl).toString();
  const sub = formatSubCode(a.code);
  const when = formatExpire(a.until, lang);
  const subject = t(`${site.brand} 加速试用明天结束`, `Your ${site.brand} acceleration trial ends tomorrow`);
  const text = mailBody([
    mailGreeting(t),
    t(
      `你的订阅 ${sub} 获赠的 ${a.nodes} 条加速线路，试用到 ${when}（北京时间）结束，到时会自动收回。原来套餐里的线路照常使用，不受影响。`,
      `The ${a.nodes} accelerated route(s) on your subscription ${sub} are a trial that ends at ${when} (Beijing time). After that they're removed automatically; your plan's own routes keep working.`,
    ),
    t(
      `觉得加速线路好用，可以升级到「极速线路」继续用，只补差价、到期时间不变：${link(`/plans/upgrade?sub=${encodeURIComponent(a.username)}`)}`,
      `If you'd like to keep them, upgrade to Premium. You only pay the difference and your expiry date stays the same: ${link(`/plans/upgrade?sub=${encodeURIComponent(a.username)}`)}`,
    ),
    mailSupportLine(t),
  ]);
  return { subject, text };
}
