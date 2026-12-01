-- 订阅分档和加速试用（docs/subscription-tiers.md）。
-- settings：后台能改的站点设置，一个 key 一行，value 是 JSON。现在有两个：
--   inbound_tiers：每个 VLESS 入站给哪几档 {"VLESS OSK": {"standard": true, "fast": true, "premium": true}, ...}。
--                  没有这一行时，第一次用会按 site.config 的 tierSeed 生成（和上线前的行为一样）
--   accel_trial：加速试用活动 {"enabled": true, "days": 3, "from": 1766000000, "until": 1766600000}
-- 以后别的后台设置也放这里，不用再加表
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

-- 管理员订阅：勾全部入站，以后新加的入站也自动给它；批量删除过期订阅时跳过。只能在后台一个一个开
ALTER TABLE marzban_users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
-- 加速试用送的入站（JSON 数组）和到期时间。到期后定时任务把这些入站去掉（他现在的档位本来就有的不去），再清空这两列
ALTER TABLE marzban_users ADD COLUMN trial_inbounds TEXT;
ALTER TABLE marzban_users ADD COLUMN trial_until INTEGER;
CREATE INDEX marzban_users_trial ON marzban_users(trial_until) WHERE trial_until IS NOT NULL;
