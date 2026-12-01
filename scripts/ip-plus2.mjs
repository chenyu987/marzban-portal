// 把 Marzban 上已有用户的备注 ip=N 从「设备数 + 1」改成「设备数 + 2」（2026-11-22 定）。一次性脚本：
//   npm run ip:plus2                   预览本地假 Marzban 上会改哪些
//   npm run ip:plus2 -- --remote       预览线上会改哪些（只读）
//   npm run ip:plus2 -- --remote --apply   真的改线上，改之前把旧备注存到 ip-plus2-backup-<时间>.json
// 规则（lib/plans.ts 的 ipPlus2Target）：备注里有 ip=N（N ≥ 1）就改成 N+1；没写 ip=、ip=0、ip=不限 的不动；
// 记了套餐、备注已经是新套餐的值（新代码续期 / 升级过）的不动。改过的用户名记在 settings 表的 ip_plus2_done，
// 再跑一次会跳过，不会加两次。只改备注里 ip= 这一项，别的内容、到期、流量、状态都不碰
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { findPlan, ipPlus2Target, setIpNote } from "../lib/plans.ts";
import { site } from "../site.config.ts";
import { confirmYes, d1, fail, marzban, q } from "./admin.mjs";

const { values } = parseArgs({
  options: { remote: { type: "boolean", default: false }, apply: { type: "boolean", default: false } },
});
const { remote, apply } = values;
const where = remote ? "【线上】" : "【本地】";

const mz = marzban(remote);

// 列出全部用户（每页 100）
async function allUsers() {
  const out = [];
  for (let offset = 0; ; offset += 100) {
    const page = await mz.api("GET", `/users?offset=${offset}&limit=100`);
    out.push(...page.users);
    if (page.users.length < 100 || out.length >= page.total) return out;
  }
}

const KEY = "ip_plus2_done";
const doneRow = d1(remote, `SELECT value FROM settings WHERE key = ${q(KEY)}`)[0];
const done = new Set(doneRow ? JSON.parse(doneRow.value) : []);
const planOf = new Map(d1(remote, "SELECT marzban_username, plan_id FROM marzban_users WHERE plan_id IS NOT NULL").map((r) => [r.marzban_username, r.plan_id]));

const changes = [];
const skipped = [];
for (const u of await allUsers()) {
  if (done.has(u.username)) {
    skipped.push(`${u.username}：之前已经改过`);
    continue;
  }
  const planId = planOf.get(u.username);
  const plan = planId ? findPlan(site.plans, planId) : undefined;
  const target = ipPlus2Target(u.note, plan ? plan.ip : null);
  if (target === null) {
    skipped.push(`${u.username}：备注「${u.note || "（空）"}」${plan ? `，套餐 ${plan.id}（新值 ip=${plan.ip}）` : ""}`);
    continue;
  }
  changes.push({ username: u.username, status: u.status, oldNote: u.note ?? "", newNote: setIpNote(u.note, target) });
}

console.log(`${where}要改 ${changes.length} 个：`);
for (const c of changes) console.log(`  ${c.username}（${c.status}）：「${c.oldNote}」→「${c.newNote}」`);
console.log(`\n不改 ${skipped.length} 个：`);
for (const s of skipped) console.log(`  ${s}`);

if (!apply) {
  console.log(`\n这是预览，什么都没改。确认没问题后加 --apply 再跑一次${remote ? "" : "（改线上还要加 --remote）"}`);
  process.exit(0);
}
if (!changes.length) process.exit(0);
if (!(await confirmYes(`\n${where}要改上面 ${changes.length} 个用户的备注，`))) fail("没改");

const backup = `ip-plus2-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(backup, JSON.stringify(changes, null, 2));
console.log(`旧备注存在 portal/${backup}（不进 git）`);

let ok = 0;
for (const c of changes) {
  try {
    await mz.ops.modifyUser(c.username, { note: c.newNote });
    done.add(c.username);
    ok++;
    console.log(`  ✓ ${c.username}：${c.newNote}`);
  } catch (e) {
    console.error(`  ✗ ${c.username}：${e.message}`);
  }
}
d1(remote, `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (${q(KEY)}, ${q(JSON.stringify([...done]))}, unixepoch(), 'ip-plus2 脚本')
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
console.log(`\n改好 ${ok} / ${changes.length} 个。IP 监控每 60 秒从面板重新读一次备注，不用重启`);
