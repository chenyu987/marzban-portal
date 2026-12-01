// 跑测试前：确认只连本地假 Marzban，并把本地数据库的结构更新到最新
import { readFileSync } from "node:fs";
import { wrangler } from "./wrangler";

export default function setup() {
  const vars = readFileSync(".dev.vars", "utf8");
  const url = /^MARZBAN_URL\s*=\s*(.*)$/m.exec(vars)?.[1]?.trim() ?? "";
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) {
    throw new Error(`.dev.vars 的 MARZBAN_URL 是 ${url}，不是本地假 Marzban。端到端测试会开订阅、改到期时间，不能连线上`);
  }
  if (!/^MAIL_DEV_LOG\s*=\s*1\s*$/m.test(vars)) {
    throw new Error(".dev.vars 里要有 MAIL_DEV_LOG=1（见 .dev.vars.example），忘记密码的测试才能跑");
  }
  if (!/^ADMIN_DEV_NO_ACCESS\s*=\s*1\s*$/m.test(vars)) {
    throw new Error(".dev.vars 里要有 ADMIN_DEV_NO_ACCESS=1（见 .dev.vars.example），管理后台的测试才能跑");
  }
  if (!/^VX_WEBHOOK\s*=\s*\S{24,}\s*$/m.test(vars) || !/^AUTO_FAILOVER\s*=\s*on\s*$/m.test(vars) || !/^STANDBYS\s*=/m.test(vars)) {
    throw new Error(".dev.vars 里要有 VX_WEBHOOK、STANDBYS 和 AUTO_FAILOVER=on（见 .dev.vars.example），自动切换的测试才能跑");
  }
  // 微林监测：只连假微林。.dev.vars 里放着真令牌、又没指向本地的话，测试会拿真令牌去调线上微林
  const vxUrl = /^VX_MCP_URL\s*=\s*(.*)$/m.exec(vars)?.[1]?.trim() ?? "";
  if (!/^VX_MCP_TOKEN\s*=\s*\S+/m.test(vars) || !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(vxUrl)) {
    throw new Error(".dev.vars 里要有 VX_MCP_TOKEN，VX_MCP_URL 要指向本地假微林（见 .dev.vars.example），节点页的测试才能跑");
  }
  wrangler(["d1", "migrations", "apply", "DB", "--local"]);
  // 后台设置（节点分档、加速试用）每次从头来：上次没跑完的测试可能留着「试用开着」，会让别的测试多出节点
  wrangler(["d1", "execute", "DB", "--local", "--command", "DELETE FROM settings"]);
}
