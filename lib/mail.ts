// 发邮件。现在接的是 Resend（https://resend.com，免费版每月 3000 封），只用它的一个 HTTP 接口，换别家只改这个文件。
// 配置（都不进 git）：
//   RESEND_API_KEY  Resend 的 API key，线上用 `wrangler secret put RESEND_API_KEY`
//   MAIL_FROM       发件人，比如 "Portal <no-reply@mail.example.com>"，域名要先在 Resend 验证过
//   MAIL_DEV_LOG=1  本地开发用：不真发，把邮件内容打印到终端
//   ADMIN_MAIL_CC   可选：管理员提醒除了发到客服邮箱，再抄送给这些邮箱（逗号分隔），线上用 `wrangler secret put ADMIN_MAIL_CC`
// 前两个都没配就是「还不能发邮件」，canSendMail() 返回 false，页面会让客人联系管理员
import { env } from "./env";
import { site } from "@/site.config";

type MailEnv = { RESEND_API_KEY?: string; MAIL_FROM?: string; MAIL_DEV_LOG?: string; ADMIN_MAIL_CC?: string };
const mailEnv = () => env() as unknown as MailEnv;

export function canSendMail(): boolean {
  const e = mailEnv();
  return e.MAIL_DEV_LOG === "1" || (!!e.RESEND_API_KEY && !!e.MAIL_FROM);
}

// 发给 Resend 的请求体。发件人是 no-reply 地址，回不了信，所以发给客人的邮件都带上回复地址 = 客服邮箱（site.contactEmail），
// 客人点「回复」就到客服那里。发给客服邮箱自己的（管理员提醒）不加。cc 只有管理员提醒用
export function mailPayload(from: string, to: string, subject: string, text: string, replyTo: string | null = site.contactEmail ?? null, cc: string[] = []) {
  return { from, to: [to], subject, text, ...(cc.length ? { cc } : {}), ...(replyTo && replyTo !== to ? { reply_to: replyTo } : {}) };
}

// ADMIN_MAIL_CC 拆成邮箱列表：逗号或空白分隔；不像邮箱的、重复的、和收件人一样的都去掉
export function parseCc(raw: string | undefined, to: string): string[] {
  const seen = new Set([to.toLowerCase()]);
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[,，;；\s]+/)) {
    const a = part.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a) || seen.has(a.toLowerCase())) continue;
    seen.add(a.toLowerCase());
    out.push(a);
  }
  return out;
}

// 发成功返回 true。失败只记日志、返回 false，不把服务商的报错给客人看
export async function sendMail(to: string, subject: string, text: string, cc: string[] = []): Promise<boolean> {
  const e = mailEnv();
  if (e.MAIL_DEV_LOG === "1") {
    const replyTo = mailPayload("", to, subject, text).reply_to;
    console.log(`[mail] 收件人 ${to}${cc.length ? `（抄送 ${cc.join("、")}）` : ""}${replyTo ? `（回复到 ${replyTo}）` : ""}\n主题：${subject}\n${text}`);
    return true;
  }
  if (!e.RESEND_API_KEY || !e.MAIL_FROM) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${e.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(mailPayload(e.MAIL_FROM, to, subject, text, site.contactEmail ?? null, cc)),
    });
    if (!res.ok) {
      console.error(`mail: Resend 返回 ${res.status}：${await res.text()}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("mail: 发送失败", err);
    return false;
  }
}

// 管理员提醒（新客人、待对账、掉线、被墙、自动切换）：发到客服邮箱（转给管理员），同时抄送 ADMIN_MAIL_CC。
// 没配发信或没配客服邮箱就不发，返回 false
export async function sendAdminMail(subject: string, text: string): Promise<boolean> {
  if (!canSendMail() || !site.contactEmail) return false;
  return sendMail(site.contactEmail, subject, text, parseCc(mailEnv().ADMIN_MAIL_CC, site.contactEmail));
}
