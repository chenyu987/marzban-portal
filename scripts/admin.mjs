// 管理员命令行脚本共用的东西：读写 D1、连 Marzban、确认提示。
// record-payment.mjs 和 orders.mjs 都用这一份，免得两边各写一遍连线上的逻辑。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { formatBytes, formatExpire } from "../lib/format.ts";
import { site } from "../site.config.ts";
import { initialTierMap, makeInboundPlanner, newTags, parseCopies, parseTags, parseTierMap, parseTrial, planTier, tiersEnabled, withNewTags } from "../lib/tiers.ts";

export function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// SQL 字符串字面量
export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// 跑一条 SQL，返回结果行。remote 为 true 写线上库，否则写本地开发库
export function d1(remote, sql) {
  const out = wrangler(["d1", "execute", "DB", remote ? "--remote" : "--local", "--json", "--command", sql]);
  return JSON.parse(out)[0].results;
}

// 直接用 node 跑 wrangler，不经过 npx：Windows 上 npx 是 npx.cmd，不开 shell 起不来，
// 开 shell 又会把 SQL 里的引号和换行搞乱
const wranglerBin = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
export function wrangler(args) {
  return execFileSync(process.execPath, [wranglerBin, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

export async function confirmYes(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = (await rl.question(`${prompt}输入 yes 继续：`)).trim() === "yes";
  rl.close();
  return yes;
}

// ---- Marzban ----
// 本地：环境变量，没有就用假 Marzban（npm run mock）的默认值。
// 线上：环境变量，或者 portal/.remote.vars（不进 git，格式同 .dev.vars）。
// 不读 .dev.vars，免得本地库的单开到线上 Marzban 上
function marzbanConfig(remote) {
  const file = remote && existsSync(".remote.vars") ? readFileSync(".remote.vars", "utf8") : "";
  const fromFile = Object.fromEntries(
    file
      .split("\n")
      .map((l) => /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l))
      .filter(Boolean)
      .map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, "$2")]),
  );
  const get = (k, dev) => process.env[k] ?? fromFile[k] ?? (remote ? undefined : dev);
  const cfg = {
    url: get("MARZBAN_URL", "http://localhost:8010")?.replace(/\/+$/, ""),
    username: get("MARZBAN_USERNAME", "admin"),
    password: get("MARZBAN_PASSWORD", "admin"),
  };
  if (!cfg.url || !cfg.username || !cfg.password) {
    fail("线上 Marzban 的地址和管理员账号没配：复制 .remote.vars.example 成 .remote.vars 填好，或者设环境变量");
  }
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(cfg.url);
  if (remote && local) fail(`线上库不能配本地的 Marzban（${cfg.url}）`);
  if (!remote && !local) fail(`本地库只能连本地的假 Marzban，现在是 ${cfg.url}。要写线上请加 --remote`);
  return cfg;
}

// 返回 Marzban 客户端。ops 的格式和 lib/provision.ts 要的一样
export function marzban(remote) {
  const mz = marzbanConfig(remote);
  let token = null;

  async function api(method, path, body) {
    if (!token) {
      const res = await fetch(`${mz.url}/api/admin/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ username: mz.username, password: mz.password }),
      });
      if (!res.ok) fail(`Marzban 管理员登录失败（${res.status}）`);
      token = (await res.json()).access_token;
    }
    const res = await fetch(`${mz.url}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404 && method === "GET") return null;
    if (!res.ok) throw new Error(`Marzban ${method} ${path} 返回 ${res.status}：${await res.text()}`);
    return res.json();
  }

  const getUser = (username) => api("GET", `/user/${encodeURIComponent(username)}`);
  return {
    url: mz.url,
    api,
    getUser,
    ops: {
      findUser: getUser,
      createUser: (body) => api("POST", "/user", body),
      modifyUser: (username, body) => api("PUT", `/user/${encodeURIComponent(username)}`, body),
      resetUsage: (username) => api("POST", `/user/${encodeURIComponent(username)}/reset`),
      vlessInbounds: async () => ((await api("GET", "/inbounds")).vless ?? []).map((i) => i.tag),
    },
  };
}

// 开通 / 续期时的 ops：入站按档位算（和网页 lib/tier-store.ts 一样的规则，表也是同一张）。
// customerId 用来判断是不是第一次付费，送不送加速试用
export function tierOps(mz, remote, customerId, now) {
  const setting = (key) => d1(remote, `SELECT value FROM settings WHERE key = ${q(key)}`)[0]?.value ?? null;
  const save = (key, value, by) =>
    d1(remote, `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (${q(key)}, ${q(JSON.stringify(value))}, unixepoch(), ${q(by)})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
  let cache = null;
  const load = () =>
    (cache ??= (async () => {
      const all = await mz.ops.vlessInbounds();
      const saved = parseTierMap(setting("inbound_tiers"));
      if (saved === null) {
        const map = initialTierMap(all, site.tierSeed);
        save("inbound_tiers", map, "初始化");
        return { map, all };
      }
      const added = newTags(saved, all);
      if (!added.length) return { map: saved, all };
      const map = withNewTags(saved, all);
      save("inbound_tiers", map, "发现新入站");
      // Marzban 会把新入站默认给所有已有用户：记进待处理，网页的定时任务分批从客人身上去掉（lib/tier-store.ts 的 processPendingExclude）
      save("pending_exclude", [...new Set([...parseTags(setting("pending_exclude")), ...added])], "发现新入站");
      return { map, all };
    })());
  const inbounds = makeInboundPlanner({
    plans: site.plans,
    map: async () => (await load()).map,
    all: async () => (await load()).all,
    user: async (u) => {
      const r = d1(remote, `SELECT plan_id, is_admin, trial_inbounds FROM marzban_users WHERE marzban_username = ${q(u)}`)[0];
      return { isAdmin: r?.is_admin === 1, planId: r?.plan_id ?? null, trial: parseTags(r?.trial_inbounds) };
    },
    // 每次活动每人一次
    trialUsed: async (campaign) => d1(remote, `SELECT trial_campaign FROM customers WHERE id = ${Number(customerId)}`)[0]?.trial_campaign === campaign,
    trial: async () => parseTrial(setting("accel_trial")),
    // 中转节点送试用版（后台「分档」页建好的）
    copies: async () => parseCopies(setting("trial_copies")),
    now,
  });
  return { ...mz.ops, inbounds };
}

// 开通成功、送了加速试用时记下来（到期由定时任务去掉，前一天发邮件），并记下这个客人这次活动拿过了
export function recordTrial(remote, customerId, result) {
  if (result.kind !== "done" || !result.trial?.tags.length) return;
  d1(remote, `INSERT INTO marzban_users (marzban_username, trial_inbounds, trial_until, trial_notified)
    VALUES (${q(result.username)}, ${q(JSON.stringify(result.trial.tags))}, ${Number(result.trial.until)}, 0)
    ON CONFLICT (marzban_username) DO UPDATE SET trial_inbounds = excluded.trial_inbounds, trial_until = excluded.trial_until, trial_notified = 0`);
  d1(remote, `UPDATE customers SET trial_campaign = ${Number(result.trial.campaign)} WHERE id = ${Number(customerId)}`);
  console.log(`🎁 送了加速试用：${result.trial.tags.join("、")}，到 ${formatExpire(result.trial.until)} 自动去掉`);
}

const TIER_LABEL = { standard: "标准", fast: "高速", premium: "极速" };
// 确认前显示的档位（分档时才显示）
export const tierText = (plan) => (tiersEnabled(site.plans) ? `，${TIER_LABEL[planTier(plan)]}档（节点按后台「节点分档」页）` : "");

export const describeUser = (u) =>
  `到期 ${formatExpire(u.expire || null)}，流量 ${formatBytes(u.used_traffic)} / ${u.data_limit ? formatBytes(u.data_limit) : "不限"}，备注 ${u.note || "（空）"}`;
